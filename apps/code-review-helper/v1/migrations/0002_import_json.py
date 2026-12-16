"""Import reviews.json and settings.json (the storage before SQLite), then rename them to *.imported."""

import json
from pathlib import Path

import core


def up(con, data_dir):
    reviews_file = Path(data_dir) / "reviews.json"
    settings_file = Path(data_dir) / "settings.json"
    for k, v in (core.read_json(settings_file, {}) or {}).items():
        con.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, json.dumps(v, ensure_ascii=False)))
    for key, r in (core.read_json(reviews_file, {"reviews": {}}).get("reviews") or {}).items():
        con.execute(
            "INSERT OR IGNORE INTO reviews (key, repo, repo_name, head, name, created, updated, archived) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (key, r["repo"], r.get("repoName", r["repo"]), r["head"], r.get("name") or r["head"],
             r["created"], r["updated"], 1 if r.get("archived") else 0))
        for path, m in (r.get("all") or {}).items():
            con.execute("INSERT OR IGNORE INTO file_marks (review_key, track, commit_sha, path, hash, at) VALUES (?, 'all', '', ?, ?, ?)",
                        (key, path, m["hash"], m["at"]))
        for sha, marks in (r.get("commits") or {}).items():
            for path, m in marks.items():
                con.execute("INSERT OR IGNORE INTO file_marks (review_key, track, commit_sha, path, hash, at) VALUES (?, 'commit', ?, ?, ?, ?)",
                            (key, sha, path, m["hash"], m["at"]))
        for bucket, paths in (r.get("regions") or {}).items():
            track, _, sha = bucket.partition("|")
            for path, marks in paths.items():
                for m in marks:
                    con.execute(
                        "INSERT INTO block_marks (review_key, track, commit_sha, path, label, line, size, hash, kind, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (key, track, sha, path, m["label"], m["line"], m["size"], m["hash"], m["kind"], m["at"]))
        for n in r.get("notes") or []:
            con.execute(
                "INSERT OR IGNORE INTO notes (id, review_key, track, commit_sha, path, side, line, end_line, ref, type, text, resolved, created, updated, anchor)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (n["id"], key, n.get("track", "all"), n.get("commit"), n["path"], n.get("side", "new"), n["line"],
                 n.get("endLine", n["line"]), n.get("ref", "WORKTREE"), n["type"], n["text"], 1 if n.get("resolved") else 0,
                 n["created"], n.get("updated", n["created"]), json.dumps(n.get("anchor") or {"lines": [], "before": [], "after": []}, ensure_ascii=False)))


def after(data_dir):
    for name in ("reviews.json", "settings.json"):
        f = Path(data_dir) / name
        if f.exists():
            f.rename(f.with_name(f.name + ".imported"))
