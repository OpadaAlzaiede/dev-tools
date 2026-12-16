"""Import the folders from data/folders.json (Workflows before SQLite), then rename it to .imported."""

import json


def up(con, data_dir):
    old = data_dir / "folders.json"
    if not old.is_file():
        return
    cfg = json.loads(old.read_text(encoding="utf-8"))
    known = set()
    for i, f in enumerate(cfg.get("folders") or [], 1):
        con.execute("INSERT OR IGNORE INTO folders (id, name, created, position) VALUES (?, ?, ?, ?)", (f["id"], f["name"], f.get("created") or 0, i))
        known.add(f["id"])
    for wf_id, folder in (cfg.get("of") or {}).items():
        if folder in known:  # an assignment to a folder that no longer exists was ignored before too
            con.execute("INSERT OR REPLACE INTO workflow_folders (workflow, folder_id) VALUES (?, ?)", (wf_id, folder))


def after(data_dir):
    old = data_dir / "folders.json"
    if old.is_file():
        old.rename(old.with_name("folders.json.imported"))
