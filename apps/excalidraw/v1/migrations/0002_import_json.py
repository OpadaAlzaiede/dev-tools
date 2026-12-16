"""Import the old JSON files (index.json, library.json) into the database, then rename them to
*.imported. Does nothing on a fresh install."""

import json

import core


def up(con, data_dir):
    index_file = data_dir / "index.json"
    if index_file.is_file():
        index = core.read_json(index_file, {})
        for f in index.get("folders", []):
            con.execute("INSERT OR IGNORE INTO folders (id, name, created) VALUES (?, ?, ?)", (f["id"], f.get("name", ""), f.get("created", 0)))
        folders = {r[0] for r in con.execute("SELECT id FROM folders")}
        for key in ("drawings", "trash"):
            for d in index.get(key, []):
                folder = d.get("folder") if d.get("folder") in folders else None
                con.execute(
                    "INSERT OR IGNORE INTO drawings (id, name, created, updated, elements, folder, mermaid, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (d["id"], d.get("name", ""), d.get("created", 0), d.get("updated", 0), d.get("elements"), folder, d.get("mermaid"),
                     (d.get("deleted") or 0) if key == "trash" else None),
                )

    library_file = data_dir / "library.json"
    if library_file.is_file():
        for position, item in enumerate(core.read_json(library_file, {}).get("items", [])):
            ident = item.get("id") if isinstance(item, dict) else None
            con.execute("INSERT INTO library_items (position, id, item) VALUES (?, ?, ?)",
                        (position, ident if isinstance(ident, str) else None, json.dumps(item, ensure_ascii=False)))


def after(data_dir):
    for name in ("index.json", "library.json"):
        if (data_dir / name).is_file():
            (data_dir / name).rename(data_dir / f"{name}.imported")
