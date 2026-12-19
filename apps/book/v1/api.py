"""Book API, mounted under /book/api/.

Notebooks with pages you write on line by line, draw on by hand, and place Excalidraw shapes on.
Everything is in apps/book/data/app.db (tables books, book_groups, pages, shapes; see migrations/).

    GET  books                      the shelf: every book with its page count and last writing time, and every group
    POST book-create {name, color, direction, group?}
                                    a new book with its first page; direction ltr (opens from the left) or rtl
    POST book-update {id, name?, color?, direction?, group?}
                                    group: a group id, or "" / null for the top of the shelf
    POST book-delete {id}           the book and all its pages
    POST group-create {name, parent?}
    POST group-update {id, name?, parent?}
                                    rename, or move under another group ("" / null: the top); never into itself
    POST group-delete {id}          the group only: its books and groups move up to its parent
    GET  book?id                    one book with all its pages (text, strokes, shapes)
    POST page-add {book, after?, before?}
                                    a new empty page: at the end, or right after / before a page
    POST page-save {id, text, strokes, shapes}
                                    the whole content of one page; sets `written` the first time the
                                    page gets content (cleared when it is emptied) and `updated` on every change
    POST page-delete {id}

Page units: a page is 600 x 840; strokes and shapes use those units, so they scale with the page.
"""

import json
import secrets
import time

import core

COLORS = ("#b45309", "#1d4ed8", "#15803d", "#b91c1c", "#6d28d9", "#0f766e", "#374151", "#be185d")
MAX_TEXT = 20_000
MAX_SHAPE_SVG = 2_000_000


def new_id():
    return secrets.token_hex(6)


def clean_name(value, fallback="Untitled book"):
    return " ".join(str(value or "").split())[:120] or fallback


def clean_direction(value):
    return "rtl" if value == "rtl" else "ltr"


def clean_color(value):
    value = str(value or "")
    return value if value in COLORS else COLORS[0]


# ---------------------------------------------------------------- reads
def book_row(con, book_id):
    row = con.execute("SELECT * FROM books WHERE id = ?", (book_id,)).fetchone()
    if not row:
        raise core.HttpError("unknown book", 404)
    return dict(row)


def page_dict(con, row):
    page = dict(row)
    page["strokes"] = json.loads(page["strokes"] or "[]")
    page["shapes"] = [
        {**dict(s), "elements": json.loads(s["elements"])}
        for s in con.execute("SELECT id, x, y, w, h, elements, svg FROM shapes WHERE page_id = ? ORDER BY position", (row["id"],))
    ]
    del page["book_id"]
    return page


def books(req, query):
    with core.db(__file__) as con:
        out = core.rows(con.execute("""
            SELECT b.*, COUNT(p.id) AS pages, COALESCE(SUM(p.written IS NOT NULL), 0) AS written_pages,
                   MAX(p.updated) AS last_written
            FROM books b LEFT JOIN pages p ON p.book_id = b.id
            GROUP BY b.id ORDER BY b.position, b.created"""))
        groups = core.rows(con.execute("SELECT * FROM book_groups ORDER BY name COLLATE NOCASE, created"))
    req.send_json({"books": out, "groups": groups, "colors": COLORS})


def book(req, query):
    book_id = query.get("id", [""])[0]
    with core.db(__file__) as con:
        b = book_row(con, book_id)
        b["pages"] = [page_dict(con, r) for r in con.execute("SELECT * FROM pages WHERE book_id = ? ORDER BY position", (book_id,))]
    req.send_json(b)


# ---------------------------------------------------------------- books
def book_create(req, query):
    body = req.json_body()
    now = time.time()
    book_id = new_id()
    with core.db(__file__, write=True) as con:
        position = con.execute("SELECT COALESCE(MAX(position), 0) + 1 FROM books").fetchone()[0]
        con.execute("INSERT INTO books (id, name, color, direction, group_id, created, updated, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (book_id, clean_name(body.get("name")), clean_color(body.get("color")), clean_direction(body.get("direction")),
                     group_value(con, body.get("group")), now, now, position))
        con.execute("INSERT INTO pages (id, book_id, position, created) VALUES (?, ?, 1, ?)", (new_id(), book_id, now))
    req.send_json({"id": book_id})


def book_update(req, query):
    body = req.json_body()
    with core.db(__file__, write=True) as con:
        b = book_row(con, body.get("id"))
        name = clean_name(body["name"]) if "name" in body else b["name"]
        color = clean_color(body["color"]) if "color" in body else b["color"]
        direction = clean_direction(body["direction"]) if "direction" in body else b["direction"]
        group = group_value(con, body["group"]) if "group" in body else b["group_id"]
        con.execute("UPDATE books SET name = ?, color = ?, direction = ?, group_id = ?, updated = ? WHERE id = ?",
                    (name, color, direction, group, time.time(), b["id"]))
    req.send_json({"ok": True})


def book_delete(req, query):
    with core.db(__file__, write=True) as con:
        if not con.execute("DELETE FROM books WHERE id = ?", (req.json_body().get("id"),)).rowcount:
            raise core.HttpError("unknown book", 404)
    req.send_json({"ok": True})


# ---------------------------------------------------------------- groups
def group_row(con, group_id):
    row = con.execute("SELECT * FROM book_groups WHERE id = ?", (group_id,)).fetchone()
    if not row:
        raise core.HttpError("unknown group", 404)
    return dict(row)


def group_value(con, value):
    """The group a book or group goes in: an existing group id, or None (the top of the shelf)."""
    return group_row(con, value)["id"] if value else None


def group_create(req, query):
    body = req.json_body()
    with core.db(__file__, write=True) as con:
        group = {"id": new_id(), "name": clean_name(body.get("name"), "New group"),
                 "parent": group_value(con, body.get("parent")), "created": time.time()}
        con.execute("INSERT INTO book_groups (id, name, parent, created) VALUES (:id, :name, :parent, :created)", group)
    req.send_json(group)


def group_update(req, query):
    body = req.json_body()
    with core.db(__file__, write=True) as con:
        g = group_row(con, body.get("id"))
        name = clean_name(body["name"], g["name"]) if "name" in body else g["name"]
        parent = group_value(con, body["parent"]) if "parent" in body else g["parent"]
        up = parent
        while up:  # walking up from the new parent must never reach this group, or it would hold itself
            if up == g["id"]:
                raise core.HttpError("a group cannot go inside itself or one of its own groups")
            up = con.execute("SELECT parent FROM book_groups WHERE id = ?", (up,)).fetchone()[0]
        con.execute("UPDATE book_groups SET name = ?, parent = ? WHERE id = ?", (name, parent, g["id"]))
    req.send_json({"ok": True})


def group_delete(req, query):
    with core.db(__file__, write=True) as con:
        g = group_row(con, req.json_body().get("id"))
        # Nothing is lost: what the group held moves up one level.
        con.execute("UPDATE books SET group_id = ? WHERE group_id = ?", (g["parent"], g["id"]))
        con.execute("UPDATE book_groups SET parent = ? WHERE parent = ?", (g["parent"], g["id"]))
        con.execute("DELETE FROM book_groups WHERE id = ?", (g["id"],))
    req.send_json({"ok": True})



# ---------------------------------------------------------------- pages
def renumber(con, book_id):
    for i, (page_id,) in enumerate(con.execute("SELECT id FROM pages WHERE book_id = ? ORDER BY position, created", (book_id,)).fetchall(), 1):
        con.execute("UPDATE pages SET position = ? WHERE id = ?", (i, page_id))


def page_add(req, query):
    body = req.json_body()
    now = time.time()
    page_id = new_id()
    with core.db(__file__, write=True) as con:
        b = book_row(con, body.get("book"))
        after = con.execute("SELECT position FROM pages WHERE id = ? AND book_id = ?", (body.get("after"), b["id"])).fetchone()
        before = con.execute("SELECT position FROM pages WHERE id = ? AND book_id = ?", (body.get("before"), b["id"])).fetchone()
        if after or before:  # make room right after / before that page
            position = after[0] + 1 if after else before[0]
            con.execute("UPDATE pages SET position = position + 1 WHERE book_id = ? AND position >= ?", (b["id"], position))
        else:
            position = con.execute("SELECT COALESCE(MAX(position), 0) + 1 FROM pages WHERE book_id = ?", (b["id"],)).fetchone()[0]
        con.execute("INSERT INTO pages (id, book_id, position, created) VALUES (?, ?, ?, ?)", (page_id, b["id"], position, now))
        con.execute("UPDATE books SET updated = ? WHERE id = ?", (now, b["id"]))
        page = page_dict(con, con.execute("SELECT * FROM pages WHERE id = ?", (page_id,)).fetchone())
    req.send_json(page)


def clean_strokes(strokes):
    if not isinstance(strokes, list):
        raise core.HttpError("strokes must be a list")
    out = []
    for s in strokes:
        points = [[round(float(p[0]), 1), round(float(p[1]), 1)] for p in (s.get("points") or []) if isinstance(p, list) and len(p) >= 2]
        if points:
            out.append({"color": str(s.get("color") or "#1e3a8a")[:20], "width": max(0.5, min(40.0, float(s.get("width") or 2))), "points": points})
    return out


def clean_shapes(shapes):
    if not isinstance(shapes, list):
        raise core.HttpError("shapes must be a list")
    out, seen = [], set()
    for s in shapes:
        svg = str(s.get("svg") or "")
        if not svg.lstrip().startswith("<svg") or len(svg) > MAX_SHAPE_SVG:
            raise core.HttpError("a shape must be an SVG image (and not too large)")
        shape_id = str(s.get("id") or "")[:40]
        if not shape_id or shape_id in seen:
            shape_id = new_id()
        seen.add(shape_id)
        out.append({
            "id": shape_id,
            "x": float(s.get("x") or 0), "y": float(s.get("y") or 0),
            "w": max(4.0, float(s.get("w") or 100)), "h": max(4.0, float(s.get("h") or 100)),
            "elements": json.dumps(s.get("elements") or [], ensure_ascii=False),
            "svg": svg,
        })
    return out


def page_save(req, query):
    body = req.json_body()
    text = str(body.get("text") or "")
    if len(text) > MAX_TEXT:
        raise core.HttpError("this page has too much text")
    strokes = clean_strokes(body.get("strokes") or [])
    shapes = clean_shapes(body.get("shapes") or [])
    now = time.time()
    with core.db(__file__, write=True) as con:
        row = con.execute("SELECT * FROM pages WHERE id = ?", (body.get("id"),)).fetchone()
        if not row:
            raise core.HttpError("unknown page", 404)
        old_shapes = [(s["id"], s["x"], s["y"], s["w"], s["h"], s["elements"], s["svg"])
                      for s in con.execute("SELECT * FROM shapes WHERE page_id = ? ORDER BY position", (row["id"],))]
        new_shapes = [(s["id"], s["x"], s["y"], s["w"], s["h"], s["elements"], s["svg"]) for s in shapes]
        strokes_json = json.dumps(strokes, separators=(",", ":"))
        changed = text != row["text"] or strokes_json != row["strokes"] or new_shapes != old_shapes
        if changed:
            has_content = bool(text.strip() or strokes or shapes)
            written = (row["written"] or now) if has_content else None  # an emptied page is empty again
            con.execute("UPDATE pages SET text = ?, strokes = ?, written = ?, updated = ? WHERE id = ?",
                        (text, strokes_json, written, now, row["id"]))
            con.execute("DELETE FROM shapes WHERE page_id = ?", (row["id"],))
            for i, s in enumerate(shapes):
                con.execute("INSERT INTO shapes (id, page_id, x, y, w, h, elements, svg, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            (s["id"], row["id"], s["x"], s["y"], s["w"], s["h"], s["elements"], s["svg"], i))
            con.execute("UPDATE books SET updated = ? WHERE id = ?", (now, row["book_id"]))
        page = con.execute("SELECT written, updated FROM pages WHERE id = ?", (row["id"],)).fetchone()
    req.send_json({"id": row["id"], "written": page["written"], "updated": page["updated"], "changed": changed})


def page_delete(req, query):
    page_id = req.json_body().get("id")
    with core.db(__file__, write=True) as con:
        row = con.execute("SELECT book_id FROM pages WHERE id = ?", (page_id,)).fetchone()
        if not row:
            raise core.HttpError("unknown page", 404)
        if con.execute("SELECT COUNT(*) FROM pages WHERE book_id = ?", (row["book_id"],)).fetchone()[0] == 1:
            raise core.HttpError("a book keeps at least one page")
        con.execute("DELETE FROM pages WHERE id = ?", (page_id,))
        renumber(con, row["book_id"])
        con.execute("UPDATE books SET updated = ? WHERE id = ?", (time.time(), row["book_id"]))
    req.send_json({"ok": True})


ROUTES = {
    "books": books,
    "book": book,
    "book-create": book_create,
    "book-update": book_update,
    "book-delete": book_delete,
    "group-create": group_create,
    "group-update": group_update,
    "group-delete": group_delete,
    "page-add": page_add,
    "page-save": page_save,
    "page-delete": page_delete,
}
