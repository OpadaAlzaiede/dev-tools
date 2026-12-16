"""Excalidraw API: your drawings, kept on the Dev Tools server, and the .excalidraw files of the active repo (read only).

Loaded by DevTools/server.py and mounted under /excalidraw/api/.

    GET  list                     -> drawings (id, name, created, updated, folder?), newest first, folders, + trash count
    GET  drawing?id=              -> one drawing: meta + scene (Excalidraw JSON)
    GET  thumb?id=                -> its SVG preview
    POST create  {name, scene?, mermaid?, folder?}  -> new drawing (mermaid: diagram source to convert when it opens)
    POST save    {id, scene, svg?, name?, base?}  -> 409 when it was saved elsewhere after `base` (its `updated`)
    POST rename  {id, name}
    POST duplicate {id}
    POST delete  {id}             -> moves it to the trash
    POST move    {ids, folder}    -> puts drawings in a folder ("" = no folder)
    POST folder-create {name}     -> new folder
    POST folder-rename {id, name}
    POST folder-delete {id}       -> deletes the folder; its drawings stay, outside any folder
    GET  trash                    -> drawings in the trash
    POST restore {id}
    POST purge   {id}             -> deletes it from the trash for good
    GET  library / POST library {items}   -> your shape library
    GET  repo-files               -> .excalidraw files of the active repo
    GET  repo-file?path=          -> one of them (read only)

Data: apps/excalidraw/data/ (app.db: drawings, folders, trash and the shape library; drawings/<id>.excalidraw + <id>.svg, trash/).
Nothing is ever written inside a repo.
"""

import json
import os
import re
import secrets
import shutil
import time
from pathlib import Path

import core

DATA = core.app_data(__file__)
DRAWINGS = DATA / "drawings"
TRASH = DATA / "trash"
ID_RE = re.compile(r"^[a-f0-9]{12}$")
SKIP_DIRS = {"node_modules", "vendor", ".git", "storage", ".idea", ".vscode"}
MAX_REPO_FILE = 20 * 1024 * 1024


def empty_scene():
    return {"type": "excalidraw", "version": 2, "source": "devtools", "elements": [], "appState": {}, "files": {}}


def one(query, key, default=""):
    return (query.get(key) or [default])[0]


def check_id(value, what="drawing"):
    if not isinstance(value, str) or not ID_RE.match(value):
        raise core.HttpError(f"bad {what} id")
    return value


def clean_name(value, fallback="Untitled"):
    name = re.sub(r"\s+", " ", str(value or "")).strip()[:120]
    return name or fallback


def write_text(path: Path, text: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def scene_file(drawing_id, folder=DRAWINGS):
    return folder / f"{drawing_id}.excalidraw"


def thumb_file(drawing_id, folder=DRAWINGS):
    return folder / f"{drawing_id}.svg"


def meta_of(row):
    """A drawing row as the API shows it: no folder / mermaid keys when empty, `deleted` only in the trash."""
    return {k: v for k, v in dict(row).items() if v is not None}


def entry(con, drawing_id, trashed=False):
    row = con.execute("SELECT * FROM drawings WHERE id = ? AND (deleted IS NOT NULL) = ?", (drawing_id, trashed)).fetchone()
    if not row:
        raise core.HttpError("not in the trash" if trashed else "drawing not found", 404)
    return meta_of(row)


def folder_entry(con, folder_id):
    row = con.execute("SELECT * FROM folders WHERE id = ?", (folder_id,)).fetchone()
    if not row:
        raise core.HttpError("folder not found", 404)
    return dict(row)


def folder_value(con, value):
    """The folder a drawing goes in: a folder id that exists, or None (no folder)."""
    if not value:
        return None
    return folder_entry(con, check_id(value, "folder"))["id"]


def stats(scene):
    return {"elements": sum(1 for e in scene.get("elements", []) if not e.get("isDeleted"))}


# ---------------------------------------------------------------- drawings
def list_drawings(req, query):
    with core.db(__file__) as con:
        drawings = [meta_of(r) for r in con.execute("SELECT * FROM drawings WHERE deleted IS NULL ORDER BY updated DESC")]
        folders = core.rows(con.execute("SELECT * FROM folders ORDER BY rowid"))
        in_trash = con.execute("SELECT COUNT(*) FROM drawings WHERE deleted IS NOT NULL").fetchone()[0]
    for d in drawings:
        d["thumb"] = thumb_file(d["id"]).is_file()
    req.send_json({"drawings": drawings, "folders": folders, "trash": in_trash})


def drawing(req, query):
    drawing_id = check_id(one(query, "id"))
    with core.db(__file__) as con:
        meta = entry(con, drawing_id)
    try:
        scene = json.loads(scene_file(drawing_id).read_text(encoding="utf-8"))
    except FileNotFoundError:
        scene = empty_scene()
    req.send_json({**meta, "scene": scene})


def thumb(req, query):
    p = thumb_file(check_id(one(query, "id")))
    if not p.is_file():
        raise core.HttpError("no preview", 404)
    req.send_bytes(p.read_bytes(), "image/svg+xml; charset=utf-8")


def create(req, query):
    body = req.json_body()
    now = time.time()
    scene = body.get("scene") if isinstance(body.get("scene"), dict) else empty_scene()
    mermaid = str(body["mermaid"])[:200_000] if body.get("mermaid") else None  # converted to shapes by the page when it first opens
    with core.db(__file__, write=True) as con:
        folder = folder_value(con, body.get("folder"))
        drawing_id = secrets.token_hex(6)
        write_text(scene_file(drawing_id), json.dumps(scene, ensure_ascii=False))
        con.execute(
            "INSERT INTO drawings (id, name, created, updated, elements, folder, mermaid) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (drawing_id, clean_name(body.get("name")), now, now, stats(scene)["elements"], folder, mermaid),
        )
        meta = entry(con, drawing_id)
    req.send_json(meta)


def save(req, query):
    body = req.json_body()
    drawing_id = check_id(body.get("id"))
    scene = body.get("scene")
    if not isinstance(scene, dict) or not isinstance(scene.get("elements"), list):
        raise core.HttpError("scene must be an Excalidraw scene")

    with core.db(__file__, write=True) as con:
        meta = entry(con, drawing_id)
        base = body.get("base")
        if base and not body.get("force") and meta["updated"] > float(base) + 0.001:
            raise core.HttpError("this drawing was saved from another tab after you opened it", 409)
        name = clean_name(body["name"]) if body.get("name") is not None else meta["name"]
        # mermaid is cleared: it is converted (or replaced) by now
        con.execute("UPDATE drawings SET updated = ?, name = ?, mermaid = NULL, elements = ? WHERE id = ?",
                    (time.time(), name, stats(scene)["elements"], drawing_id))
        write_text(scene_file(drawing_id), json.dumps(scene, ensure_ascii=False))
        svg = body.get("svg")
        if svg == "":
            thumb_file(drawing_id).unlink(missing_ok=True)  # nothing drawn: no preview
        elif isinstance(svg, str) and svg.lstrip().startswith("<svg"):
            write_text(thumb_file(drawing_id), svg)
        meta = entry(con, drawing_id)
    req.send_json(meta)


def rename(req, query):
    body = req.json_body()
    drawing_id = check_id(body.get("id"))
    with core.db(__file__, write=True) as con:
        meta = entry(con, drawing_id)
        con.execute("UPDATE drawings SET name = ? WHERE id = ?", (clean_name(body.get("name"), meta["name"]), drawing_id))
        meta = entry(con, drawing_id)
    req.send_json(meta)


def duplicate(req, query):
    drawing_id = check_id(req.json_body().get("id"))
    with core.db(__file__, write=True) as con:
        src = entry(con, drawing_id)
        now = time.time()
        new_id = secrets.token_hex(6)
        meta = {**src, "id": new_id, "name": clean_name(f"{src['name']} (copy)"), "created": now, "updated": now}
        if scene_file(drawing_id).is_file():
            shutil.copyfile(scene_file(drawing_id), scene_file(new_id))
        if thumb_file(drawing_id).is_file():
            shutil.copyfile(thumb_file(drawing_id), thumb_file(new_id))
        con.execute(
            "INSERT INTO drawings (id, name, created, updated, elements, folder, mermaid) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (new_id, meta["name"], now, now, meta.get("elements"), meta.get("folder"), meta.get("mermaid")),
        )
    req.send_json(meta)


def move_to_folder(req, query):
    body = req.json_body()
    ids = body.get("ids")
    if not isinstance(ids, list) or not ids:
        raise core.HttpError("ids must be a list of drawing ids")
    ids = [check_id(i) for i in ids]

    with core.db(__file__, write=True) as con:
        folder = folder_value(con, body.get("folder"))
        for drawing_id in ids:
            entry(con, drawing_id)
            con.execute("UPDATE drawings SET folder = ? WHERE id = ?", (folder, drawing_id))
    req.send_json({"ok": True, "folder": folder})


# ---------------------------------------------------------------- folders
def folder_create(req, query):
    folder = {"id": secrets.token_hex(6), "name": clean_name(req.json_body().get("name"), "New folder"), "created": time.time()}
    with core.db(__file__, write=True) as con:
        con.execute("INSERT INTO folders (id, name, created) VALUES (:id, :name, :created)", folder)
    req.send_json(folder)


def folder_rename(req, query):
    body = req.json_body()
    folder_id = check_id(body.get("id"), "folder")
    with core.db(__file__, write=True) as con:
        folder = folder_entry(con, folder_id)
        con.execute("UPDATE folders SET name = ? WHERE id = ?", (clean_name(body.get("name"), folder["name"]), folder_id))
        folder = folder_entry(con, folder_id)
    req.send_json(folder)


def folder_delete(req, query):
    folder_id = check_id(req.json_body().get("id"), "folder")
    with core.db(__file__, write=True) as con:
        folder_entry(con, folder_id)
        con.execute("DELETE FROM folders WHERE id = ?", (folder_id,))  # its drawings (trash too) are left without a folder
    req.send_json({"ok": True})


# ---------------------------------------------------------------- trash
def move(drawing_id, src: Path, dst: Path):
    dst.mkdir(parents=True, exist_ok=True)
    for f in (scene_file(drawing_id, src), thumb_file(drawing_id, src)):
        if f.is_file():
            os.replace(f, dst / f.name)


def delete(req, query):
    drawing_id = check_id(req.json_body().get("id"))
    with core.db(__file__, write=True) as con:
        entry(con, drawing_id)
        con.execute("UPDATE drawings SET deleted = ? WHERE id = ?", (time.time(), drawing_id))
        move(drawing_id, DRAWINGS, TRASH)
    req.send_json({"ok": True})


def trash(req, query):
    with core.db(__file__) as con:
        items = [meta_of(r) for r in con.execute("SELECT * FROM drawings WHERE deleted IS NOT NULL ORDER BY deleted DESC")]
    for d in items:
        d["thumb"] = thumb_file(d["id"], TRASH).is_file()
    req.send_json({"drawings": items})


def trash_thumb(req, query):
    p = thumb_file(check_id(one(query, "id")), TRASH)
    if not p.is_file():
        raise core.HttpError("no preview", 404)
    req.send_bytes(p.read_bytes(), "image/svg+xml; charset=utf-8")


def restore(req, query):
    drawing_id = check_id(req.json_body().get("id"))
    with core.db(__file__, write=True) as con:
        entry(con, drawing_id, trashed=True)
        con.execute("UPDATE drawings SET deleted = NULL WHERE id = ?", (drawing_id,))
        move(drawing_id, TRASH, DRAWINGS)
    req.send_json({"ok": True})


def purge(req, query):
    drawing_id = check_id(req.json_body().get("id"))
    with core.db(__file__, write=True) as con:
        entry(con, drawing_id, trashed=True)
        con.execute("DELETE FROM drawings WHERE id = ?", (drawing_id,))
        for f in (scene_file(drawing_id, TRASH), thumb_file(drawing_id, TRASH)):
            f.unlink(missing_ok=True)
    req.send_json({"ok": True})


# ---------------------------------------------------------------- shape library
def library(req, query):
    if req.command == "POST":
        items = req.json_body().get("items")
        if not isinstance(items, list):
            raise core.HttpError("items must be a list")
        with core.db(__file__, write=True) as con:
            con.execute("DELETE FROM library_items")
            for position, item in enumerate(items):
                ident = item.get("id") if isinstance(item, dict) else None
                con.execute("INSERT INTO library_items (position, id, item) VALUES (?, ?, ?)",
                            (position, ident if isinstance(ident, str) else None, json.dumps(item, ensure_ascii=False)))
    with core.db(__file__) as con:
        items = [json.loads(r["item"]) for r in con.execute("SELECT item FROM library_items ORDER BY position")]
    req.send_json({"items": items})


# ---------------------------------------------------------------- the active repo (read only)
def repo_files(req, query):
    repo = core.active_repo()
    base = Path(repo["path"]).resolve()
    files = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in sorted(filenames):
            if name.lower().endswith((".excalidraw", ".excalidraw.json")):
                p = Path(dirpath) / name
                st = p.stat()
                files.append({"path": p.relative_to(base).as_posix(), "size": st.st_size, "mtime": st.st_mtime})
    req.send_json({"repo": repo["name"], "files": files})


def repo_file(req, query):
    repo = core.active_repo()
    rel = one(query, "path")
    if not rel.lower().endswith((".excalidraw", ".excalidraw.json")):
        raise core.HttpError("not an .excalidraw file")
    p = core.repo_file(repo, rel)
    if not p.is_file():
        raise core.HttpError("file not found", 404)
    if p.stat().st_size > MAX_REPO_FILE:
        raise core.HttpError("file too large")
    try:
        scene = json.loads(p.read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        raise core.HttpError(f"not a valid Excalidraw file: {e}")
    req.send_json({"path": rel, "repo": repo["name"], "scene": scene})


ROUTES = {
    "list": list_drawings,
    "drawing": drawing,
    "thumb": thumb,
    "create": create,
    "save": save,
    "rename": rename,
    "duplicate": duplicate,
    "delete": delete,
    "move": move_to_folder,
    "folder-create": folder_create,
    "folder-rename": folder_rename,
    "folder-delete": folder_delete,
    "trash": trash,
    "trash-thumb": trash_thumb,
    "restore": restore,
    "purge": purge,
    "library": library,
    "repo-files": repo_files,
    "repo-file": repo_file,
}
