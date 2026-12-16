"""Workflows API: workflow Markdown files kept on the Dev Tools server (format: ../FORMAT.md).

Loaded by DevTools/server.py and mounted under /workflows/api/.

    GET  list                       -> workflows (id, title, description, boxes, updated, folder?), newest first, + folders
    GET  get?id=                    -> one workflow: id, content (Markdown), updated (file time), path (on disk), folder
    POST create    {title, folder?} -> new workflow from a small template
    POST import    {name, content, folder?}  -> new workflow from a .md file (id from its front matter or file name)
    POST save      {id, content, base?}   -> 409 when it was saved elsewhere after `base` (its `updated`)
    POST duplicate {id}
    POST delete    {id}             -> moves it to the trash
    POST restore   {id}             -> puts it back (Undo)
    POST move      {ids, folder}    -> puts workflows in a folder ("" = no folder)
    POST folder-create {name} / folder-rename {id, name} / folder-delete {id} (its workflows stay, outside any folder)

Data: apps/workflows/data/<id>.md, trash in apps/workflows/data/.trash/, folders in apps/workflows/data/app.db
(tables folders and workflow_folders). Folders never move the files, so a workflow's path and links stay the same.
A fresh install gets the examples (../examples/*.md) copied in by a migration, so there is something to open.
"""

import os
import re
import secrets
import threading
import time
from pathlib import Path

import core

DIR = core.app_data(__file__)
TRASH = DIR / ".trash"
FOLDER_RE = re.compile(r"^[a-f0-9]{12}$")
EXAMPLES = Path(__file__).resolve().parent / "examples"
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
MAX_SIZE = 2 * 1024 * 1024
FRONT_RE = re.compile(r"\A---\n(.*?)\n---\n", re.S)
_lock = threading.RLock()  # one write at a time: the file and its folder row change together


def one(query, key, default=""):
    return (query.get(key) or [default])[0]


def check_id(value):
    if not isinstance(value, str) or not ID_RE.match(value):
        raise core.HttpError("bad workflow id")
    return value


def path_of(wf_id, folder=DIR):
    return folder / f"{wf_id}.md"


def slug(text):
    s = re.sub(r"[^a-z0-9]+", "-", str(text or "").lower()).strip("-")[:60].strip("-")
    return s or "workflow"


def free_id(base):
    base = slug(base)
    wf_id, n = base, 2
    while path_of(wf_id).exists():
        wf_id, n = f"{base}-{n}", n + 1
    return wf_id


def front_matter(text):
    m = FRONT_RE.match(text)
    out = {}
    if m:
        for line in m.group(1).splitlines():
            key, sep, val = line.partition(":")
            if sep and key.strip():
                out[key.strip()] = val.strip()
    return out


def with_id(text, wf_id):
    """The text with `template: workflow` first and `workflow: <id>` in its front matter (added when missing)."""
    m = FRONT_RE.match(text)
    if not m:
        return f"---\ntemplate: workflow\nworkflow: {wf_id}\n---\n\n{text.lstrip()}"
    body = m.group(1)
    if re.search(r"^workflow:", body, re.M):
        body = re.sub(r"^workflow:.*$", f"workflow: {wf_id}", body, count=1, flags=re.M)
    else:
        body = f"workflow: {wf_id}\n{body}"
    body = re.sub(r"^template:.*\n?", "", body, flags=re.M).rstrip("\n")
    return f"---\ntemplate: workflow\n{body}\n---\n{text[m.end():]}"


def check_content(content):
    if not isinstance(content, str):
        raise core.HttpError("content must be text")
    if len(content.encode("utf-8")) > MAX_SIZE:
        raise core.HttpError("workflow file too large")
    return content.replace("\r\n", "\n")


def write_text(path: Path, text: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def summary(p: Path):
    text = p.read_text(encoding="utf-8")
    fm = front_matter(text)
    in_fence, boxes = False, 0
    for line in text.splitlines():
        if line.lstrip().startswith(("```", "~~~")):
            in_fence = not in_fence
        elif not in_fence and re.match(r"^#{2,6}\s", line):
            boxes += 1
    return {
        "id": p.stem,
        "title": fm.get("title") or p.stem,
        "description": fm.get("description", ""),
        "strictness": fm.get("strictness", ""),
        "boxes": boxes,
        "updated": p.stat().st_mtime,
    }


# ---------------------------------------------------------------- folders
def folder_rows(con):
    return core.rows(con.execute("SELECT id, name, created FROM folders ORDER BY position, id"))


def folder_entry(con, folder_id):
    row = con.execute("SELECT id, name, created FROM folders WHERE id = ?", (folder_id,)).fetchone()
    if not row:
        raise core.HttpError("folder not found", 404)
    return dict(row)


def folder_value(con, value):
    """The folder a workflow goes in: a folder id that exists, or None (no folder)."""
    if not value:
        return None
    if not isinstance(value, str) or not FOLDER_RE.match(value):
        raise core.HttpError("bad folder id")
    return folder_entry(con, value)["id"]


def folder_of(con, wf_id):
    row = con.execute("SELECT folder_id FROM workflow_folders WHERE workflow = ?", (wf_id,)).fetchone()
    return row["folder_id"] if row else None


def put_in(con, wf_id, folder):
    """Remember the folder of a new workflow (checked before the file is written)."""
    if folder:
        con.execute("INSERT OR REPLACE INTO workflow_folders (workflow, folder_id) VALUES (?, ?)", (wf_id, folder))


def checked_folder(value):
    with core.db(__file__) as con:
        return folder_value(con, value)


def move(req, query):
    body = req.json_body()
    ids = body.get("ids")
    if not isinstance(ids, list) or not ids:
        raise core.HttpError("ids must be a list of workflow ids")
    ids = [check_id(i) for i in ids]
    for wf_id in ids:
        if not path_of(wf_id).is_file():
            raise core.HttpError(f"workflow not found: {wf_id}", 404)
    with core.db(__file__, write=True) as con:
        folder = folder_value(con, body.get("folder"))
        for wf_id in ids:
            if folder:
                put_in(con, wf_id, folder)
            else:
                con.execute("DELETE FROM workflow_folders WHERE workflow = ?", (wf_id,))
    req.send_json({"ok": True, "folder": folder})


def folder_create(req, query):
    name = re.sub(r"\s+", " ", str(req.json_body().get("name") or "")).strip()[:120] or "New folder"
    folder = {"id": secrets.token_hex(6), "name": name, "created": time.time()}
    with core.db(__file__, write=True) as con:
        con.execute(
            "INSERT INTO folders (id, name, created, position) VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM folders))",
            (folder["id"], name, folder["created"]),
        )
    req.send_json(folder)


def folder_rename(req, query):
    body = req.json_body()
    with core.db(__file__, write=True) as con:
        f = folder_entry(con, folder_value(con, body.get("id")))
        f["name"] = re.sub(r"\s+", " ", str(body.get("name") or "")).strip()[:120] or f["name"]
        con.execute("UPDATE folders SET name = ? WHERE id = ?", (f["name"], f["id"]))
    req.send_json(f)


def folder_delete(req, query):
    body = req.json_body()
    with core.db(__file__, write=True) as con:
        folder = folder_value(con, body.get("id"))
        folder_entry(con, folder)
        con.execute("DELETE FROM folders WHERE id = ?", (folder,))  # its workflow_folders rows go with it
    req.send_json({"ok": True})


# ---------------------------------------------------------------- routes
def list_workflows(req, query):
    with core.db(__file__) as con:
        folders = folder_rows(con)
        of = {r["workflow"]: r["folder_id"] for r in con.execute("SELECT workflow, folder_id FROM workflow_folders")}
    items = []
    for p in DIR.glob("*.md"):
        try:
            item = summary(p)
        except (OSError, UnicodeDecodeError) as e:
            item = {"id": p.stem, "title": p.stem, "description": f"cannot read: {e}", "boxes": 0, "updated": 0}
        if p.stem in of:
            item["folder"] = of[p.stem]
        items.append(item)
    items.sort(key=lambda w: w["updated"], reverse=True)
    req.send_json({"workflows": items, "folders": folders})


def get(req, query):
    p = path_of(check_id(one(query, "id")))
    if not p.is_file():
        raise core.HttpError("workflow not found", 404)
    with core.db(__file__) as con:
        folder = folder_of(con, p.stem)
    req.send_json({"id": p.stem, "content": p.read_text(encoding="utf-8"), "updated": p.stat().st_mtime, "path": str(p), "folder": folder})


def template(wf_id, title):
    return (
        f"---\ntemplate: workflow\nworkflow: {wf_id}\ntitle: {title}\ndescription: \nstrictness: strict\n---\n\n"
        f"# {title} {{#{wf_id}}}\n\n## First step {{#first-step}}\n\nWhat the agent does here.\n"
    )


def create(req, query):
    body = req.json_body()
    title = re.sub(r"\s+", " ", str(body.get("title") or "")).strip()[:120] or "New workflow"
    folder = checked_folder(body.get("folder"))
    with _lock:
        wf_id = free_id(title)
        write_text(path_of(wf_id), template(wf_id, title))
        with core.db(__file__) as con:
            put_in(con, wf_id, folder)
    req.send_json({"id": wf_id})


def import_file(req, query):
    body = req.json_body()
    content = check_content(body.get("content"))
    fm = front_matter(content)
    name = re.sub(r"\.md$", "", str(body.get("name") or ""), flags=re.I)
    folder = checked_folder(body.get("folder"))
    with _lock:
        wf_id = free_id(fm.get("workflow") or name or "imported")
        write_text(path_of(wf_id), with_id(content, wf_id))
        with core.db(__file__) as con:
            put_in(con, wf_id, folder)
    req.send_json({"id": wf_id})


def save(req, query):
    body = req.json_body()
    wf_id = check_id(body.get("id"))
    content = check_content(body.get("content"))
    p = path_of(wf_id)
    with _lock:
        if not p.is_file():
            raise core.HttpError("workflow not found", 404)
        base = body.get("base")
        if base and not body.get("force") and p.stat().st_mtime > float(base) + 0.001:
            raise core.HttpError("this workflow was saved from another tab after you opened it", 409)
        write_text(p, with_id(content, wf_id))
        updated = p.stat().st_mtime
    req.send_json({"id": wf_id, "updated": updated})


def duplicate(req, query):
    wf_id = check_id(req.json_body().get("id"))
    src = path_of(wf_id)
    if not src.is_file():
        raise core.HttpError("workflow not found", 404)
    text = src.read_text(encoding="utf-8")
    title = front_matter(text).get("title") or wf_id
    with _lock:
        new_id = free_id(f"{wf_id}-copy")
        text = with_id(text, new_id)
        text = re.sub(r"^title:.*$", f"title: {title} (copy)", text, count=1, flags=re.M)
        write_text(path_of(new_id), text)
        with core.db(__file__) as con:
            put_in(con, new_id, folder_of(con, wf_id))  # the copy goes in the same folder
    req.send_json({"id": new_id})


def delete(req, query):
    wf_id = check_id(req.json_body().get("id"))
    with _lock:
        if not path_of(wf_id).is_file():
            raise core.HttpError("workflow not found", 404)
        TRASH.mkdir(parents=True, exist_ok=True)
        os.replace(path_of(wf_id), path_of(wf_id, TRASH))
    req.send_json({"ok": True})


def restore(req, query):
    wf_id = check_id(req.json_body().get("id"))
    with _lock:
        if not path_of(wf_id, TRASH).is_file():
            raise core.HttpError("not in the trash", 404)
        if path_of(wf_id).exists():
            raise core.HttpError("a workflow with this id exists again", 409)
        os.replace(path_of(wf_id, TRASH), path_of(wf_id))
    req.send_json({"ok": True})


ROUTES = {
    "list": list_workflows,
    "get": get,
    "create": create,
    "import": import_file,
    "save": save,
    "duplicate": duplicate,
    "delete": delete,
    "restore": restore,
    "move": move,
    "folder-create": folder_create,
    "folder-rename": folder_rename,
    "folder-delete": folder_delete,
}
