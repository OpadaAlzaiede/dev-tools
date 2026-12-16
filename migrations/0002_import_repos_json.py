"""Import the repo list from data/repos.json (Dev Tools before SQLite), then rename it to .imported."""

import json


def up(con, data_dir):
    old = data_dir / "repos.json"
    if not old.is_file():
        return
    cfg = json.loads(old.read_text(encoding="utf-8"))
    for i, r in enumerate(cfg.get("repos") or [], 1):
        con.execute("INSERT OR IGNORE INTO repos (id, name, path, position) VALUES (?, ?, ?, ?)", (r["id"], r["name"], r["path"], i))
    if cfg.get("active"):
        con.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('active_repo', ?)", (cfg["active"],))


def after(data_dir):
    old = data_dir / "repos.json"
    if old.is_file():
        old.rename(old.with_name("repos.json.imported"))
