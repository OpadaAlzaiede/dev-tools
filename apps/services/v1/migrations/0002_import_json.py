"""Import services.json and state.json (the storage before SQLite), then rename them to *.imported."""

from pathlib import Path

import core


def up(con, data_dir):
    config = Path(data_dir) / "services.json"
    state = Path(data_dir) / "state.json"
    for i, s in enumerate(core.read_json(config, {}).get("services", [])):
        con.execute(
            "INSERT OR IGNORE INTO services (id, name, cwd, kind, start, stop, logs, port, url, position)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (s["id"], s.get("name", ""), s.get("cwd", ""), s.get("kind", "detached"), s.get("start", ""),
             s.get("stop", ""), s.get("logs", ""), s.get("port"), s.get("url", ""), i))
        for j, a in enumerate(s.get("actions") or []):
            con.execute("INSERT OR IGNORE INTO actions (service_id, position, name, cmd) VALUES (?, ?, ?, ?)",
                        (s["id"], j, a.get("name", ""), a.get("cmd", "")))
    for sid, p in core.read_json(state, {}).items():
        con.execute("INSERT OR IGNORE INTO processes (service_id, pid, since) VALUES (?, ?, ?)",
                    (sid, p["pid"], p.get("since", 0)))


def after(data_dir):
    for name in ("services.json", "state.json"):
        f = Path(data_dir) / name
        if f.exists():
            f.rename(f.with_name(f.name + ".imported"))
