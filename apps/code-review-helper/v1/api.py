"""Code Review Helper API, mounted under /code-review-helper/api/.

Reads the active Dev Tools repo with read-only git commands only (never stage, commit, checkout,
fetch). Its own state (reviews, finished marks, notes, settings) is in the SQLite database
DevTools/apps/code-review-helper/data/app.db; the snapshots of reviewed versions are files in
data/snapshots/.

    GET  refs                         branches, remote branches, tags, current branch, default base, last fetch
    GET  compare?base&head&mode&uncommitted[&committed=0]
                                      (committed=0: All changes = only the uncommitted work)
                                      commits of the range + files of "All changes" with review state
    GET  commit?sha&head              files of one commit (sha = UNCOMMITTED for the working tree) + state
    GET  diff?from&to&path[&old][&untracked][&context][&ws]
                                      unified diff of one file (to = sha or WORKTREE)
    GET  blob?ref&path                whole file at a commit or in the working tree
    GET  since?head&track&commit&path&to[&context]
                                      diff from the version you marked finished to the current one
    POST mark {head, track, commit?, path, ref, finished}
    POST mark-many {head, track, commit?, finished, files?: [{path, ref}]}
                                      several files at once (a folder, everything); for a commit
                                      without files, all files of that commit
    GET  reviews / POST review {key, name?, archived?}
    GET  notes?head[&from&to]         notes of the review; with from/to, each note is located in that
                                      version (it follows its code; "outdated" when the code is gone)
    POST note {head, track, commit?, path, side, line, endLine, ref, type, text}
    POST note-update {head, id, text?, type?, resolved?} / POST note-delete {head, id}
    GET  outline?ref&path             classes / functions / methods of a file version, with line ranges
    GET  usages?ref&name              where a name is used in the repo (git grep, whole words)
    GET  definition?ref&name          where a name is declared (function / method / class / const ...)
    GET  blame?ref&path&start&end     who last changed those lines + the file's recent history
    GET  moves?from&to                lines moved from one place to another (git --color-moved)
    GET  folds?ref&path               regions that can be folded (braces / brackets / doc comments)
    GET  region-marks?head&track&commit&ref
                                      blocks (methods, classes, any foldable region) marked reviewed, located
                                      in that version: reviewed | changed (content differs) | gone
    POST region-mark {head, track, commit?, path, ref, start, end, reviewed}
    GET  checks?from&to&head&logFrom&logTo
                                      automatic flags on the changed lines + commit / branch rules
    GET  search?from&to&q&side        search the changed lines (side = added | removed | both)
    GET  tools                        installed editors and browsers
    POST open-file {path, line} / POST open-url {url}
                                      open in the IDE / browser picked in settings (the only things
                                      this app starts; it never runs anything else)
    GET  settings / POST settings {...}
"""

import difflib
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import time
import uuid
from pathlib import Path

import core

WORKTREE = "WORKTREE"
UNCOMMITTED = "UNCOMMITTED"
EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"  # git's well-known empty tree

DATA = core.app_data(__file__)
SNAPSHOTS = DATA / "snapshots"

DEFAULT_SETTINGS = {
    "theme": "auto",               # auto | light | dark
    "fontSize": 13,
    "layout": "split",             # split | unified | auto (split on wide screens)
    "context": 3,                  # lines of context around changes
    "ignoreWhitespace": False,
    "longLines": "scroll",         # scroll (the diff scrolls sideways) | wrap
    "syncSides": True,             # side by side: the two halves scroll sideways together
    "foldReviewed": True,          # fold a block when you mark it reviewed
    "minimap": True,               # one file in full screen: a mini map of the file at the right
    "mode": "pr",                  # pr (since the branches split) | direct (tip to tip)
    "includeUncommitted": True,
    "hideCommitted": True,         # All changes shows only uncommitted work (checked-out branch)
    "hideMerges": True,
    "commitOrder": "newest",       # newest | oldest first in the commit list
    "collapseFinished": True,
    "grouping": "layers",          # layers (Laravel layers in review order) | tree (folders)
    "reviewOrder": ["migrations", "models", "enums", "dtos", "queries", "services", "jobs", "auth", "requests",
                    "controllers", "resources", "routes", "config", "lang", "views", "frontend", "tests", "seeds",
                    "docs", "other"],
    "showSymbols": True,           # changed classes / methods on each file
    "wordDiff": True,              # highlight the changed words inside a line
    "showMoves": True,             # mark code moved from one place to another
    "jiraUrl": "",                 # e.g. https://your-site.atlassian.net/browse/
    # step 4: checks (each can be switched off) and tools
    "checkDebug": True, "checkTodo": True, "checkMigrations": True, "checkRules": True,
    "checkTranslations": True, "checkSensitive": True, "hideNoise": True, "checkSize": True, "checkTests": True,
    "ide": None, "ideCommand": "",           # code | cursor | phpstorm | zed | subl | custom
    "browser": None, "browserCommand": "",   # this | google-chrome | firefox | ... | custom
}

MAX_COMMITS = 500
MAX_BLOB = 3 * 1024 * 1024
REF_RE = re.compile(r"^[\w./@{}^~+-]+$")


# ---------------------------------------------------------------- helpers
def repo():
    return core.active_repo()


def g(*args, **kw):
    return core.git(repo()["path"], *args, **kw)


def param(query, name, default=""):
    return query.get(name, [default])[0]


def check_ref(ref):
    if not ref or ref.startswith("-") or ".." in ref or not REF_RE.match(ref):
        raise core.HttpError(f"not a valid ref: {ref!r}")
    return ref


def rev(ref):
    """Full sha of a commit-ish."""
    check_ref(ref)
    try:
        return g("rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}").strip()
    except core.GitError:
        raise core.HttpError(f"unknown branch or commit: {ref}", 404)


def current_branch():
    return g("branch", "--show-current").strip()


def worktree_head(head):
    """True when `head` is what the active repo's working tree has checked out."""
    return head == "HEAD" or (head and head == current_branch())


def is_binary(data: bytes):
    return b"\x00" in data[:8000]


def zsplit(out):
    return [t for t in out.split("\x00") if t != ""] if out else []


def parse_name_status(out):
    """--name-status -z output -> {path: (status, old_path)}"""
    tokens, i, files = zsplit(out), 0, {}
    while i < len(tokens):
        status = tokens[i]
        if status[0] in "RC":
            old, new = tokens[i + 1], tokens[i + 2]
            files[new] = (status[0], old, int(status[1:] or 0))
            i += 3
        else:
            files[tokens[i + 1]] = (status[0], None, None)
            i += 2
    return files


def parse_numstat(out):
    """--numstat -z output -> {path: (added, deleted)}; None counts for binary files."""
    stats, parts, i = {}, out.split("\x00") if out else [], 0
    while i < len(parts):
        chunk = parts[i]
        if not chunk:
            i += 1
            continue
        a, d, path = chunk.split("\t", 2)
        if path == "":           # rename: the next two tokens are old and new path
            path = parts[i + 2]
            i += 3
        else:
            i += 1
        stats[path] = (None, None) if a == "-" else (int(a), int(d))
    return stats


def count_lines(path: Path):
    try:
        data = path.read_bytes()
    except OSError:
        return 0, True
    if is_binary(data):
        return None, True
    return data.count(b"\n") + (0 if data.endswith(b"\n") or not data else 1), False


def worktree_hashes(paths):
    """Blob hashes of working-tree files, without writing anything (hash-object, no -w)."""
    root = Path(repo()["path"])
    existing = [p for p in paths if (root / p).is_file()]
    if not existing:
        return {}
    out = g("hash-object", "--stdin-paths", input="\n".join(existing).encode())
    return dict(zip(existing, out.split()))


def tree_hashes(sha, paths):
    if not paths:
        return {}
    wanted = set(paths)
    out = g("ls-tree", "-r", "-z", "--full-tree", sha)
    hashes = {}
    for entry in zsplit(out):
        meta, _, path = entry.partition("\t")
        if path in wanted:
            hashes[path] = meta.split()[2]
    return hashes


def untracked_files():
    return zsplit(g("ls-files", "--others", "--exclude-standard", "-z"))


def diff_files(a, b):
    """Files changed from commit a to b (a sha, or WORKTREE for the working tree incl. untracked files)."""
    to = [] if b == WORKTREE else [b]
    status = parse_name_status(g("diff", "-M", "--name-status", "-z", a, *to))
    stats = parse_numstat(g("diff", "-M", "--numstat", "-z", a, *to))
    files = []
    for path, (st, old, similarity) in status.items():
        added, deleted = stats.get(path, (0, 0))
        files.append({
            "path": path, "oldPath": old, "status": st, "similarity": similarity,
            "additions": added, "deletions": deleted, "binary": added is None, "untracked": False,
        })
    if b == WORKTREE:
        root = Path(repo()["path"])
        for path in untracked_files():
            if path in status:
                continue
            lines, binary = count_lines(root / path)
            files.append({
                "path": path, "oldPath": None, "status": "A", "similarity": None,
                "additions": lines, "deletions": 0, "binary": binary, "untracked": True,
            })
    # The version fingerprint of each file's new side: what "finished" is tied to.
    live = [f["path"] for f in files if f["status"] != "D"]
    hashes = worktree_hashes(live) if b == WORKTREE else tree_hashes(b, live)
    for f in files:
        f["hash"] = "deleted" if f["status"] == "D" else hashes.get(f["path"], "")
    files.sort(key=lambda f: f["path"])
    return files


def uncommitted_labels(files):
    staged = set(zsplit(g("diff", "--cached", "--name-only", "-z")))
    unstaged = set(zsplit(g("diff", "--name-only", "-z")))
    for f in files:
        labels = []
        if f["untracked"]:
            labels.append("new")
        if f["path"] in staged or (f["oldPath"] and f["oldPath"] in staged):
            labels.append("staged")
        if f["path"] in unstaged:
            labels.append("unstaged")
        f["labels"] = labels
    return files


# ---------------------------------------------------------------- review state
def review_key(head):
    return f"{repo()['id']}::{head}"


def empty_review(head):
    now = int(time.time())
    return {"repo": repo()["id"], "repoName": repo()["name"], "head": head, "name": head,
            "created": now, "updated": now, "archived": False, "all": {}, "commits": {}}


def load_review(head):
    """The review of a branch with its finished marks: all = {path: mark}, commits = {sha: {path: mark}}.
    A branch that was never reviewed gets an empty one (nothing is stored)."""
    key = review_key(head)
    with core.db(__file__) as con:
        row = con.execute("SELECT * FROM reviews WHERE key = ?", (key,)).fetchone()
        if not row:
            return empty_review(head)
        marks = con.execute("SELECT track, commit_sha, path, hash, at FROM file_marks WHERE review_key = ?", (key,)).fetchall()
    review = {"repo": row["repo"], "repoName": row["repo_name"], "head": row["head"], "name": row["name"],
              "created": row["created"], "updated": row["updated"], "archived": bool(row["archived"]), "all": {}, "commits": {}}
    for m in marks:
        target = review["all"] if m["track"] == "all" else review["commits"].setdefault(m["commit_sha"], {})
        target[m["path"]] = {"hash": m["hash"], "at": m["at"]}
    return review


def touch_review(con, head):
    """Make sure the review row exists and stamp it as updated now."""
    r, key, now = repo(), review_key(head), int(time.time())
    con.execute("INSERT OR IGNORE INTO reviews (key, repo, repo_name, head, name, created, updated, archived) VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
                (key, r["id"], r["name"], head, head, now, now))
    con.execute("UPDATE reviews SET updated = ? WHERE key = ?", (now, key))
    return key


def load_settings(con=None):
    """The settings: the defaults with the saved ones on top."""
    if con is None:
        with core.db(__file__) as con:
            return load_settings(con)
    return {**DEFAULT_SETTINGS, **{r["key"]: json.loads(r["value"]) for r in con.execute("SELECT key, value FROM settings")}}


def apply_state(files, marks):
    """state: finished (marked, same version) | changed (marked, file changed since) | none."""
    for f in files:
        m = marks.get(f["path"])
        if not m:
            f["state"] = "none"
        elif m["hash"] == f["hash"]:
            f["state"] = "finished"
        else:
            f["state"] = "changed"
        f["reviewedAt"] = m["at"] if m else None
    return files


def snapshot(sha_or_wt, path):
    """Content + hash of a file version; the content is kept so 'since my review' can diff later."""
    if sha_or_wt == WORKTREE:
        p = core.repo_file(repo(), path)
        if not p.is_file():
            return "deleted"
        data = p.read_bytes()
        h = g("hash-object", "--stdin", input=data).strip()
    else:
        sha = rev(sha_or_wt)
        try:
            h = g("rev-parse", f"{sha}:{path}").strip()
        except core.GitError:
            return "deleted"
        data = g("cat-file", "blob", h, raw=True)
    SNAPSHOTS.mkdir(parents=True, exist_ok=True)
    snap = SNAPSHOTS / h
    if not snap.exists():
        snap.write_bytes(data)
    return h


# ---------------------------------------------------------------- routes
def refs(req, query):
    r = repo()
    fmt = "%(refname)%00%(objectname:short)%00%(committerdate:unix)%00%(subject)%00%(upstream:short)"
    out = g("for-each-ref", f"--format={fmt}", "refs/heads", "refs/remotes", "refs/tags")
    branches, remotes, tags = [], [], []
    for line in out.splitlines():
        name, sha, date, subject, upstream = line.split("\x00")
        item = {"sha": sha, "date": int(date or 0), "subject": subject}
        if name.startswith("refs/heads/"):
            branches.append({**item, "name": name[11:], "upstream": upstream or None})
        elif name.startswith("refs/remotes/") and not name.endswith("/HEAD"):
            remotes.append({**item, "name": name[13:]})
        elif name.startswith("refs/tags/"):
            tags.append({**item, "name": name[10:]})
    for lst in (branches, remotes, tags):
        lst.sort(key=lambda x: -x["date"])
    names = {b["name"] for b in branches}
    default_base = r.get("defaultBase") or next((n for n in ("master", "main", "develop") if n in names), None) \
        or next((n for n in ("origin/master", "origin/main") if n in {x["name"] for x in remotes}), None)
    common = Path(g("rev-parse", "--git-common-dir").strip())
    if not common.is_absolute():
        common = Path(r["path"]) / common
    fetch_head = common / "FETCH_HEAD"
    req.send_json({
        "repo": {"id": r["id"], "name": r["name"], "path": r["path"]},
        "current": current_branch() or None,
        "headSha": g("rev-parse", "HEAD").strip(),
        "defaultBase": default_base,
        "lastFetch": int(fetch_head.stat().st_mtime) if fetch_head.exists() else None,
        "branches": branches, "remotes": remotes, "tags": tags,
    })


def log_range(a, b, hide_merges):
    fmt = "%x1e%H%x00%h%x00%P%x00%an%x00%ae%x00%at%x00%s"
    args = ["log", f"--format={fmt}", "--shortstat", f"--max-count={MAX_COMMITS}"]
    if hide_merges:
        args.append("--no-merges")
    out = g(*args, f"{a}..{b}")
    commits = []
    for chunk in out.split("\x1e")[1:]:
        head, _, rest = chunk.partition("\n")
        sha, short, parents, author, email, date, subject = head.split("\x00")
        stat = lambda w: int(m.group(1)) if (m := re.search(rf"(\d+) {w}", rest)) else 0
        commits.append({
            "sha": sha, "short": short, "parents": parents.split(), "author": author, "email": email,
            "date": int(date), "subject": subject,
            "files": stat("files? changed"), "additions": stat("insertions?"), "deletions": stat("deletions?"),
        })
    return commits


def compare(req, query):
    base, head = param(query, "base"), param(query, "head")
    if not base or not head:
        raise core.HttpError("pick both branches")
    mode = param(query, "mode", "pr")
    base_sha, head_sha = rev(base), rev(head)
    merge_base = None
    if mode == "pr":
        try:
            merge_base = g("merge-base", base_sha, head_sha).strip()
        except core.GitError:
            merge_base = None  # unrelated histories: fall back to tip to tip
    start = merge_base or base_sha
    on_worktree = worktree_head(head)
    only_wt = on_worktree and param(query, "committed", "1") == "0"
    include_wt = on_worktree and (only_wt or param(query, "uncommitted", "1") == "1")
    hide_merges = load_settings()["hideMerges"]

    review = load_review(head)
    files_from = rev("HEAD") if only_wt else start
    files = apply_state(diff_files(files_from, WORKTREE if include_wt else head_sha), review["all"])
    if only_wt:
        uncommitted_labels(files)
    commits = log_range(start, head_sha, hide_merges)
    for c in commits:
        marks = review["commits"].get(c["sha"], {})
        c["finishedFiles"] = len(marks)

    uncommitted = None
    if on_worktree:
        wt = diff_files("HEAD", WORKTREE)
        marks = review["commits"].get(UNCOMMITTED, {})
        apply_state(wt, marks)
        uncommitted = {
            "files": len(wt),
            "additions": sum(f["additions"] or 0 for f in wt),
            "deletions": sum(f["deletions"] or 0 for f in wt),
            "finishedFiles": sum(f["state"] == "finished" for f in wt),
            "changedFiles": sum(f["state"] == "changed" for f in wt),
        }

    req.send_json({
        "base": base, "head": head, "mode": mode, "onlyUncommitted": only_wt,
        "baseSha": base_sha, "headSha": head_sha, "mergeBase": merge_base, "from": files_from,
        "to": WORKTREE if include_wt else head_sha,
        "onWorktree": on_worktree, "includeUncommitted": include_wt,
        "reviewKey": review_key(head), "reviewName": review["name"],
        "commits": commits, "files": files, "uncommitted": uncommitted,
        "truncatedCommits": len(commits) >= MAX_COMMITS,
        **task_context(head, start, head_sha, on_worktree),
    })


def commit(req, query):
    sha_param, head = param(query, "sha"), param(query, "head")
    review = load_review(head)
    if sha_param == UNCOMMITTED:
        if not worktree_head(head):
            raise core.HttpError("uncommitted changes only exist for the checked-out branch")
        files = uncommitted_labels(diff_files("HEAD", WORKTREE))
        apply_state(files, review["commits"].get(UNCOMMITTED, {}))
        return req.send_json({"sha": UNCOMMITTED, "from": "HEAD", "fromSha": rev("HEAD"), "to": WORKTREE, "files": files})
    sha = rev(sha_param)
    fmt = "%H%x00%h%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ct%x00%B"
    sha_full, short, parents, author, email, date, committer, cdate, body = g("show", "-s", f"--format={fmt}", sha).split("\x00", 8)
    parent = parents.split()[0] if parents.split() else EMPTY_TREE
    files = apply_state(diff_files(parent, sha), review["commits"].get(sha, {}))
    req.send_json({
        "sha": sha, "short": short, "parents": parents.split(), "from": parent, "fromSha": parent, "to": sha,
        "author": author, "email": email, "date": int(date), "committer": committer, "committerDate": int(cdate),
        "message": body.strip(), "files": files,
    })


def context_args(query):
    ctx = param(query, "context", "3")
    lines = 100000 if ctx == "full" else max(0, min(int(ctx or 3), 500))
    args = [f"-U{lines}"]
    if param(query, "ws") == "1":
        args.append("-w")
    return args, lines


def diff(req, query):
    a, b = param(query, "from"), param(query, "to")
    path, old = param(query, "path"), param(query, "old")
    core.repo_file(repo(), path)
    if old:
        core.repo_file(repo(), old)
    args, _ = context_args(query)
    base = ["diff", "-M", "--no-color", "--no-ext-diff", *args]
    if param(query, "untracked") == "1":
        # A new file not known to git yet: diff it against nothing (read only, exit code 1 = differences).
        text = g(*base, "--no-index", "--", "/dev/null", path, ok_codes=(0, 1))
    else:
        a_sha = a if a == EMPTY_TREE else rev(a)
        to = [] if b == WORKTREE else [rev(b)]
        paths = [old, path] if old and old != path else [path]
        text = g(*base, a_sha, *to, "--", *paths)
    req.send_json({"diff": text})


def read_version(ref, path):
    if ref == WORKTREE:
        p = core.repo_file(repo(), path)
        if not p.is_file():
            return None
        return p.read_bytes()
    sha = rev(ref) if ref != EMPTY_TREE else ref
    try:
        return g("show", f"{sha}:{path}", raw=True)
    except core.GitError:
        return None


def blob(req, query):
    ref, path = param(query, "ref"), param(query, "path")
    core.repo_file(repo(), path)
    data = read_version(ref, path)
    if data is None:
        return req.send_json({"exists": False, "content": ""})
    if len(data) > MAX_BLOB or is_binary(data):
        return req.send_json({"exists": True, "binary": True, "content": ""})
    req.send_json({"exists": True, "binary": False, "content": data.decode("utf-8", errors="replace")})


def since(req, query):
    head, track, commit_sha = param(query, "head"), param(query, "track"), param(query, "commit")
    path, to = param(query, "path"), param(query, "to")
    review = load_review(head)
    marks = review["all"] if track == "all" else review["commits"].get(commit_sha, {})
    mark = marks.get(path)
    if not mark:
        raise core.HttpError("this file was not marked finished", 404)
    old = b"" if mark["hash"] == "deleted" else (SNAPSHOTS / mark["hash"]).read_bytes() if (SNAPSHOTS / mark["hash"]).exists() else None
    if old is None:
        raise core.HttpError("the reviewed version is no longer stored", 410)
    new = read_version(to, path) or b""
    _, lines = context_args(query)
    old_t = old.decode("utf-8", errors="replace").splitlines(keepends=True)
    new_t = new.decode("utf-8", errors="replace").splitlines(keepends=True)
    text = "".join(difflib.unified_diff(old_t, new_t, f"a/{path}", f"b/{path}", n=lines))
    req.send_json({"diff": text, "reviewedAt": mark["at"], "binary": is_binary(old) or is_binary(new)})


def save_mark(con, head, track, commit_sha, path, ref, finished):
    key = touch_review(con, head)
    sha = "" if track == "all" else commit_sha or ""
    if finished:
        m = {"hash": snapshot(ref, path), "at": int(time.time())}
        con.execute("INSERT INTO file_marks (review_key, track, commit_sha, path, hash, at) VALUES (?, ?, ?, ?, ?, ?)"
                    " ON CONFLICT(review_key, track, commit_sha, path) DO UPDATE SET hash = excluded.hash, at = excluded.at",
                    (key, track, sha, path, m["hash"], m["at"]))
        return m
    con.execute("DELETE FROM file_marks WHERE review_key = ? AND track = ? AND commit_sha = ? AND path = ?", (key, track, sha, path))
    return None


def mark(req, query):
    b = req.json_body()
    track = b.get("track", "all")
    if track not in ("all", "commit"):
        raise core.HttpError("track must be all or commit")
    core.repo_file(repo(), b.get("path", ""))
    with core.db(__file__, write=True) as con:
        result = save_mark(con, b["head"], track, b.get("commit"), b["path"], b.get("ref", WORKTREE), bool(b.get("finished")))
    req.send_json({"ok": True, "mark": result})


def mark_many(req, query):
    b = req.json_body()
    track = b.get("track", "commit")
    if track not in ("all", "commit"):
        raise core.HttpError("track must be all or commit")
    files = b.get("files")
    if files is None:
        # A whole commit from the commit list: its files are worked out here.
        if track != "commit" or not b.get("commit"):
            raise core.HttpError("files are required")
        if b["commit"] == UNCOMMITTED:
            files = [{"path": f["path"], "ref": WORKTREE} for f in diff_files("HEAD", WORKTREE)]
        else:
            sha = rev(b["commit"])
            parents = g("show", "-s", "--format=%P", sha).split()
            files = [{"path": f["path"], "ref": sha} for f in diff_files(parents[0] if parents else EMPTY_TREE, sha)]
    for f in files:
        core.repo_file(repo(), f["path"])
    with core.db(__file__, write=True) as con:
        for f in files:
            save_mark(con, b["head"], track, b.get("commit"), f["path"], f.get("ref", WORKTREE), bool(b.get("finished")))
    req.send_json({"ok": True, "count": len(files)})


def reviews(req, query):
    with core.db(__file__) as con:
        out = core.rows(con.execute("""
            SELECT r.key, r.name, r.repo, r.repo_name AS repoName, r.head, r.created, r.updated, r.archived,
                   (SELECT COUNT(*) FROM file_marks m WHERE m.review_key = r.key AND m.track = 'all') AS finishedFiles,
                   (SELECT COUNT(*) FROM file_marks m WHERE m.review_key = r.key AND m.track = 'commit') AS finishedCommitFiles,
                   (SELECT COUNT(*) FROM notes n WHERE n.review_key = r.key) AS notes,
                   (SELECT COUNT(*) FROM notes n WHERE n.review_key = r.key AND n.resolved = 0) AS openNotes
            FROM reviews r ORDER BY r.rowid"""))
    for r in out:
        r["name"] = r["name"] or r["head"]
        r["repoName"] = r["repoName"] or r["repo"]
        r["archived"] = bool(r["archived"])
    out.sort(key=lambda r: -r["updated"])
    req.send_json({"reviews": out, "activeRepo": repo()["id"]})


def review(req, query):
    b = req.json_body()
    with core.db(__file__, write=True) as con:
        r = con.execute("SELECT head FROM reviews WHERE key = ?", (b.get("key"),)).fetchone()
        if not r:
            raise core.HttpError("review not found", 404)
        if "name" in b:
            con.execute("UPDATE reviews SET name = ? WHERE key = ?", ((b["name"] or r["head"]).strip()[:120], b["key"]))
        if "archived" in b:
            con.execute("UPDATE reviews SET archived = ? WHERE key = ?", (1 if b["archived"] else 0, b["key"]))
        con.execute("UPDATE reviews SET updated = ? WHERE key = ?", (int(time.time()), b["key"]))
    req.send_json({"ok": True})


def settings(req, query):
    if req.command == "POST":
        body = req.json_body()
        with core.db(__file__, write=True) as con:
            for k in DEFAULT_SETTINGS:
                if k in body:
                    con.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                                (k, json.dumps(body[k], ensure_ascii=False)))
    req.send_json(load_settings())


# ---------------------------------------------------------------- notes
NOTE_TYPES = ("question", "issue", "suggestion", "nit")
ANCHOR_CONTEXT = 3


def text_lines(data):
    if data is None:
        return None
    return [l.rstrip() for l in data.decode("utf-8", errors="replace").split("\n")]


def make_anchor(lines, line, end):
    """The note's own lines plus a few lines around them, to find the code again later."""
    return {
        "lines": lines[line - 1:end],
        "before": lines[max(0, line - 1 - ANCHOR_CONTEXT):line - 1],
        "after": lines[end:end + ANCHOR_CONTEXT],
    }


def locate(note, lines):
    """Where the note's code is in `lines` now: (line, endLine), or None when it is gone."""
    if lines is None:
        return None
    sel = note["anchor"]["lines"]
    n = len(sel)
    if not n:
        return None
    first = sel[0]
    cands = [i for i in range(len(lines) - n + 1) if lines[i] == first and lines[i:i + n] == sel]
    if not cands:
        return None
    before, after = note["anchor"]["before"], note["anchor"]["after"]

    def score(i):
        s = 0
        if before and lines[max(0, i - len(before)):i] == before:
            s += 2
        if after and lines[i + n:i + n + len(after)] == after:
            s += 2
        return (-s, abs(i + 1 - note["line"]))  # best context first, then the closest to where it was
    best = min(cands, key=score)
    return best + 1, best + n


def note_dict(r):
    return {"id": r["id"], "track": r["track"], "commit": r["commit_sha"], "path": r["path"], "side": r["side"],
            "line": r["line"], "endLine": r["end_line"], "ref": r["ref"], "type": r["type"], "text": r["text"],
            "resolved": bool(r["resolved"]), "created": r["created"], "updated": r["updated"], "anchor": json.loads(r["anchor"])}


def notes(req, query):
    head = param(query, "head")
    with core.db(__file__) as con:
        out = [note_dict(r) for r in con.execute("SELECT * FROM notes WHERE review_key = ? ORDER BY rowid", (review_key(head),))]
    a, b = param(query, "from"), param(query, "to")
    if a and b:
        cache = {}
        for n in out:
            ref = b if n["side"] == "new" else a
            key = (ref, n["path"])
            if key not in cache:
                try:
                    cache[key] = text_lines(read_version(ref, n["path"]))
                except core.HttpError:
                    cache[key] = None
            pos = locate(n, cache[key])
            n["at"] = {"line": pos[0], "endLine": pos[1]} if pos else None
            n["outdated"] = pos is None
    out.sort(key=lambda n: (n["path"], n["line"], n["created"]))
    req.send_json({"notes": out})


def note(req, query):
    b = req.json_body()
    path, side = b.get("path", ""), b.get("side", "new")
    core.repo_file(repo(), path)
    if side not in ("new", "old"):
        raise core.HttpError("side must be new or old")
    if b.get("type") not in NOTE_TYPES:
        raise core.HttpError("type must be one of " + ", ".join(NOTE_TYPES))
    text = (b.get("text") or "").strip()
    if not text:
        raise core.HttpError("the note is empty")
    line, end = int(b["line"]), int(b.get("endLine") or b["line"])
    line, end = min(line, end), max(line, end)
    lines = text_lines(read_version(b.get("ref", WORKTREE), path))
    if lines is None or end > len(lines):
        raise core.HttpError("that line does not exist in this version of the file")
    now = int(time.time())
    item = {
        "id": uuid.uuid4().hex[:12], "track": b.get("track", "all"), "commit": b.get("commit"),
        "path": path, "side": side, "line": line, "endLine": end, "ref": b.get("ref", WORKTREE),
        "type": b["type"], "text": text[:20000], "resolved": False, "created": now, "updated": now,
        "anchor": make_anchor(lines, line, end),
    }

    with core.db(__file__, write=True) as con:
        key = touch_review(con, b["head"])
        con.execute(
            "INSERT INTO notes (id, review_key, track, commit_sha, path, side, line, end_line, ref, type, text, resolved, created, updated, anchor)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)",
            (item["id"], key, item["track"], item["commit"], path, side, line, end, item["ref"], item["type"], item["text"],
             now, now, json.dumps(item["anchor"], ensure_ascii=False)))
    req.send_json({"ok": True, "note": item})


def find_note(con, head, note_id):
    """The stored note of a review, or a 404."""
    row = con.execute("SELECT * FROM notes WHERE id = ? AND review_key = ?", (note_id, review_key(head))).fetchone()
    if not row:
        raise core.HttpError("note not found", 404)
    return row


def note_update(req, query):
    b = req.json_body()
    with core.db(__file__, write=True) as con:
        n = note_dict(find_note(con, b.get("head"), b.get("id")))
        if "text" in b:
            text = (b["text"] or "").strip()
            if not text:
                raise core.HttpError("the note is empty")
            n["text"] = text[:20000]
        if "type" in b:
            if b["type"] not in NOTE_TYPES:
                raise core.HttpError("unknown note type")
            n["type"] = b["type"]
        if "resolved" in b:
            n["resolved"] = bool(b["resolved"])
        now = int(time.time())
        con.execute("UPDATE notes SET text = ?, type = ?, resolved = ?, updated = ? WHERE id = ?",
                    (n["text"], n["type"], 1 if n["resolved"] else 0, now, n["id"]))
        con.execute("UPDATE reviews SET updated = ? WHERE key = ?", (now, review_key(b.get("head"))))
    req.send_json({"ok": True})


def note_delete(req, query):
    b = req.json_body()
    with core.db(__file__, write=True) as con:
        find_note(con, b.get("head"), b.get("id"))
        con.execute("DELETE FROM notes WHERE id = ?", (b.get("id"),))
        con.execute("UPDATE reviews SET updated = ? WHERE key = ?", (int(time.time()), review_key(b.get("head"))))
    req.send_json({"ok": True})


# ---------------------------------------------------------------- understanding helpers
JIRA_RE = re.compile(r"\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b")


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def task_context(head, start, head_sha, on_worktree):
    """Jira keys (branch name + commit messages) and the task's docs folder (doc/dev-tasks/<date>_<name>/)."""
    keys = JIRA_RE.findall(head)
    try:
        keys += JIRA_RE.findall(g("log", "--format=%B", "--max-count=200", f"{start}..{head_sha}"))
    except core.HttpError:
        pass
    jira = list(dict.fromkeys(keys))
    # Branch "improve/2026-11-23_invoice_version_and_update_hash" -> folder "2026-11-23_invoice-version-and-update-hash".
    want = slug(head.split("/")[-1])
    docs = []
    if want:
        try:
            if on_worktree:
                root = Path(repo()["path"])
                paths = [p.relative_to(root).as_posix() for p in (root / "doc" / "dev-tasks").glob("*/*.md")] \
                    if (root / "doc" / "dev-tasks").is_dir() else []
            else:
                paths = zsplit(g("ls-tree", "-r", "-z", "--name-only", head_sha, "--", "doc/dev-tasks"))
            for p in sorted(paths):
                parts = p.split("/")
                if len(parts) == 4 and p.endswith(".md") and slug(parts[2]) == want:
                    docs.append(p)
        except (core.HttpError, OSError):
            pass
    return {"jira": jira, "taskDocs": docs}


# Outline: declarations with their line ranges, from a light scanner (strings and comments blanked first).
PHP_DECL = re.compile(r"\b(class|interface|trait|enum)\s+([A-Za-z_]\w*)|\bfunction\s+&?\s*([A-Za-z_]\w*)\s*\(")
JS_DECL = re.compile(
    r"\bclass\s+([A-Za-z_$][\w$]*)|\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*\("
    r"|^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)"
    r"|^\s*(?:(?:public|private|protected|static|async|get|set|readonly)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{=]+)?\{")
JS_NOT_METHODS = {"if", "for", "while", "switch", "catch", "function", "return", "with", "else"}


def blank_code(text, lang):
    """Replace the content of strings and comments with spaces (newlines kept), so braces can be counted."""
    out, i, n = [], 0, len(text)
    line_comment = ("//", "#") if lang == "php" else ("//",)
    while i < n:
        c = text[i]
        two = text[i:i + 2]
        if two == "/*":
            j = text.find("*/", i + 2)
            j = n if j < 0 else j + 2
            out.append(re.sub(r"[^\n]", " ", text[i:j])); i = j; continue
        if any(text.startswith(lc, i) for lc in line_comment) and not (lang == "php" and two == "#["):
            j = text.find("\n", i)
            j = n if j < 0 else j
            out.append(" " * (j - i)); i = j; continue
        if c in "'\"`":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            j = min(j + 1, n)
            out.append(c + re.sub(r"[^\n]", " ", text[i + 1:j - 1]) + (c if j - 1 > i else "")); i = j; continue
        out.append(c); i += 1
    return "".join(out)


DOC_LINE = re.compile(r"^\s*(/\*\*?|\*|\*/|#\[|//|@\w)")


def outline_of(text, lang):
    clean = blank_code(text, lang)
    raw_lines = text.split("\n")
    symbols, stack, pending, depth = [], [], None, 0
    for no, line in enumerate(clean.split("\n"), start=1):
        m = None
        for m in (PHP_DECL if lang == "php" else JS_DECL).finditer(line):
            pass
        if m:
            if lang == "php":
                kind, name = ("class", m.group(2)) if m.group(1) else ("function", m.group(3))
                if m.group(1):
                    kind = m.group(1)
                    if name in ("extends", "implements"):
                        name = "anonymous"  # return new class extends Migration { ... }
            else:
                name = next(g_ for g_ in m.groups() if g_)
                kind = "class" if m.group(1) else "function"
                if m.group(4) and name in JS_NOT_METHODS:
                    name = None
            if name:
                parent = next((s for s in reversed(stack) if s["kind"] in ("class", "interface", "trait", "enum")), None)
                if kind == "function" and parent:
                    kind = "method"
                pending = {"name": name, "kind": kind, "line": no, "end": no,
                           "parent": parent["name"] if parent else None}
        for ch in line:
            if ch == "{":
                depth += 1
                if pending:
                    pending["depth"] = depth
                    stack.append(pending)
                    symbols.append(pending)
                    pending = None
            elif ch == "}":
                if stack and stack[-1]["depth"] == depth:
                    stack.pop()["end"] = no
                depth = max(0, depth - 1)
            elif ch == ";" and pending:
                symbols.append(pending)  # abstract / interface method: no body
                pending = None
    for s in symbols:
        s.pop("depth", None)
        s["full"] = f"{s['parent']}::{s['name']}" if s["kind"] == "method" and s["parent"] else s["name"]
        # The doc comment and attributes right above a declaration belong to it.
        start = s["line"]
        while start > 1 and DOC_LINE.match(raw_lines[start - 2]):
            start -= 1
        s["start"] = start
    return symbols


FOLD_EXT = {"php", "js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "json", "css", "scss", "less", "java", "kt",
            "go", "c", "h", "cpp", "cs", "rs", "swift", "dart", "sql"}
FOLD_FUNC = re.compile(r"\bfunction\b|=>\s*[{(\[]?\s*$|^\s*(public|private|protected|static|async|get|set)\b[^=]*\(|^\s*[A-Za-z_$][\w$]*\s*\([^)]*\)\s*(:\s*[^{]+)?\{?\s*$")
FOLD_CLASS = re.compile(r"\b(class|interface|trait|enum)\b")


def folds_of(text, lang):
    """Foldable regions: multi-line {...} [...] (...) blocks and doc comments, as (start, end, kind, label)."""
    raw = text.split("\n")
    clean = blank_code(text, lang).split("\n")
    stack, regions = [], {}
    for no, line in enumerate(clean, start=1):
        for ch in line:
            if ch in "{[(":
                stack.append(no)
            elif ch in "}])" and stack:
                start = stack.pop()
                if no - start >= 2:
                    # "{" alone on its line belongs to the declaration above it (PHP style).
                    head = start
                    if clean[start - 1].strip() in ("{", "[", "(") and start > 1:
                        head = start - 1
                        while head > 1 and not clean[head - 1].strip():
                            head -= 1
                    text_ = raw[head - 1].strip()
                    kind = "class" if FOLD_CLASS.search(text_) else "function" if FOLD_FUNC.search(text_) else "block"
                    if head not in regions or regions[head]["end"] < no:
                        regions[head] = {"start": head, "end": no, "kind": kind, "label": text_[:120]}
    in_doc = None
    for no, line in enumerate(raw, start=1):
        t = line.strip()
        if in_doc is None and t.startswith("/*") and "*/" not in t:
            in_doc = no
        elif in_doc is not None and "*/" in t:
            if no - in_doc >= 2 and in_doc not in regions:
                regions[in_doc] = {"start": in_doc, "end": no, "kind": "doc", "label": raw[in_doc - 1].strip()[:120]}
            in_doc = None
    return sorted(regions.values(), key=lambda r: r["start"])


def folds(req, query):
    ref, path = param(query, "ref"), param(query, "path")
    core.repo_file(repo(), path)
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    if ext not in FOLD_EXT:
        return req.send_json({"folds": [], "supported": False})
    data = read_version(ref, path)
    if data is None or is_binary(data) or len(data) > MAX_BLOB:
        return req.send_json({"folds": [], "supported": True})
    req.send_json({"folds": folds_of(data.decode("utf-8", errors="replace"), "php" if ext == "php" else "js"), "supported": True})


# ---------------------------------------------------------------- reviewed blocks
def fold_lang(path):
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    return ("php" if ext == "php" else "js") if ext in FOLD_EXT else None


def block_hash(lines, start, end):
    return hashlib.md5("\n".join(lines[start - 1:end]).encode()).hexdigest()


def locate_block(mark, regions):
    """The region a reviewed mark points at now: same first line, closest to where it was."""
    same = [r for r in regions if r["label"] == mark["label"]]
    return min(same, key=lambda r: abs(r["start"] - mark["line"])) if same else None


def region_marks(req, query):
    head, track, commit, ref = param(query, "head"), param(query, "track", "all"), param(query, "commit"), param(query, "ref")
    bucket = {}
    with core.db(__file__) as con:
        for r in con.execute("SELECT * FROM block_marks WHERE review_key = ? AND track = ? AND commit_sha = ? ORDER BY id", (review_key(head), track, commit or "")):
            bucket.setdefault(r["path"], []).append({k: r[k] for k in ("label", "line", "size", "hash", "kind", "at")})
    out = {}
    for path, marks in bucket.items():
        lang = fold_lang(path)
        data = read_version(ref, path) if lang else None
        if data is None:
            out[path] = [{**m, "state": "gone", "start": None, "end": None} for m in marks]
            continue
        text = data.decode("utf-8", errors="replace")
        lines = [l.rstrip() for l in text.split("\n")]
        regions = folds_of(text, lang)
        items = []
        for m in marks:
            r = locate_block(m, regions)
            if not r:
                items.append({**m, "state": "gone", "start": None, "end": None})
            else:
                same = block_hash(lines, r["start"], r["end"]) == m["hash"]
                items.append({**m, "state": "reviewed" if same else "changed", "start": r["start"], "end": r["end"]})
        out[path] = items
    req.send_json({"marks": out})


def region_mark(req, query):
    b = req.json_body()
    path = b.get("path", "")
    core.repo_file(repo(), path)
    lang = fold_lang(path)
    if not lang:
        raise core.HttpError("this kind of file has no blocks to review")
    data = read_version(b.get("ref", WORKTREE), path)
    if data is None:
        raise core.HttpError("file not found in this version")
    text = data.decode("utf-8", errors="replace")
    lines = [l.rstrip() for l in text.split("\n")]
    start = int(b["start"])
    region = next((r for r in folds_of(text, lang) if r["start"] == start), None)
    if not region:
        raise core.HttpError("no foldable block starts on that line")
    track = b.get("track", "all")

    commit = b.get("commit") or ""
    with core.db(__file__, write=True) as con:
        key = touch_review(con, b["head"])
        where = "review_key = ? AND track = ? AND commit_sha = ? AND path = ?"
        marks = core.rows(con.execute(f"SELECT * FROM block_marks WHERE {where} ORDER BY id", (key, track, commit, path)))
        regions = folds_of(text, lang)
        # Drop any mark that points at this block now (re-marking replaces it).
        for m in marks:
            if (locate_block(m, regions) or {}).get("start") == start:
                con.execute("DELETE FROM block_marks WHERE id = ?", (m["id"],))
        if b.get("reviewed"):
            con.execute("INSERT INTO block_marks (review_key, track, commit_sha, path, label, line, size, hash, kind, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (key, track, commit, path, region["label"], start, region["end"] - start,
                         block_hash(lines, region["start"], region["end"]), region["kind"], int(time.time())))
    req.send_json({"ok": True})


def outline(req, query):
    ref, path = param(query, "ref"), param(query, "path")
    core.repo_file(repo(), path)
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
    lang = "php" if ext == "php" else "js" if ext in ("js", "mjs", "cjs", "ts", "tsx", "jsx", "vue") else None
    if not lang or path.endswith(".blade.php"):
        return req.send_json({"symbols": [], "supported": False})
    data = read_version(ref, path)
    if data is None or is_binary(data) or len(data) > MAX_BLOB:
        return req.send_json({"symbols": [], "supported": True})
    req.send_json({"symbols": outline_of(data.decode("utf-8", errors="replace"), lang), "supported": True})


def usages(req, query):
    ref, name = param(query, "ref"), param(query, "name")
    if not re.fullmatch(r"[A-Za-z_$][\w$]{1,100}", name or ""):
        raise core.HttpError("not a valid name")
    args = ["grep", "-n", "-I", "-w", "-F", "--full-name", "-e", name]
    if ref == WORKTREE:
        args.append("--untracked")
    else:
        args.append(rev(ref))
    args += ["--", ".", ":!vendor", ":!node_modules", ":!public/build", ":!storage"]
    out = g(*args, ok_codes=(0, 1))
    matches = []
    for line in out.splitlines():
        if ref != WORKTREE:
            line = line.split(":", 1)[1]  # drop "<sha>:"
        path, _, rest = line.partition(":")
        no, _, text = rest.partition(":")
        if no.isdigit():
            matches.append({"path": path, "line": int(no), "text": text.strip()[:300]})
    total = len(matches)
    req.send_json({"name": name, "total": total, "matches": matches[:400]})


def definition(req, query):
    ref, name = param(query, "ref"), param(query, "name")
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,100}", name or ""):
        raise core.HttpError("not a valid name")
    sp = "[[:space:]]"
    patterns = [
        f"function{sp}+&?{sp}*{name}{sp}*\\(",                                   # PHP / JS functions and methods
        f"(class|interface|trait|enum){sp}+{name}([^A-Za-z0-9_]|$)",                 # PHP / JS types
        f"(const|let|var){sp}+{name}{sp}*=",                                       # constants, JS functions in variables
        f"^{sp}*case{sp}+{name}{sp}*[=;]",                                         # PHP enum cases
        f"^{sp}*((async|static|get|set|public|private|protected){sp}+)*{name}{sp}*\\([^)]*\\){sp}*(:[^{{]*)?\\{{",  # JS class methods
    ]
    args = ["grep", "-n", "-I", "-E", "--full-name"]
    for pat in patterns:
        args += ["-e", pat]
    if ref == WORKTREE:
        args.append("--untracked")
    else:
        args.append(rev(ref))
    args += ["--", ".", ":!vendor", ":!node_modules", ":!public/build", ":!storage", ":!*.min.js"]
    out = g(*args, ok_codes=(0, 1))
    found = []
    for line in out.splitlines():
        if ref != WORKTREE:
            line = line.split(":", 1)[1]
        path, _, rest = line.partition(":")
        no, _, text = rest.partition(":")
        if not no.isdigit():
            continue
        t = text.strip()
        kind = ("class" if re.search(r"\b(class|interface|trait|enum)\s", t) else "function" if "function" in t or "(" in t
                else "case" if t.startswith("case") else "const")
        found.append({"path": path, "line": int(no), "text": t[:240], "kind": kind})
    if not found and name[:1].isupper():
        found = vendor_classes(name)
    req.send_json({"name": name, "definitions": found[:60]})


_vendor_index = {}


def vendor_classes(name):
    """Framework / package classes live in vendor/ (not tracked by git): find <Name>.php there (PSR-4) on disk."""
    root = Path(repo()["path"]) / "vendor"
    if not root.is_dir():
        return []
    key = str(root)
    if key not in _vendor_index:  # one walk per server run: file name -> paths
        index = {}
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if d not in ("tests", "Tests", "test", "docs", ".git", "node_modules")]
            for fn in filenames:
                if fn.endswith(".php") and fn[:1].isupper():
                    index.setdefault(fn[:-4], []).append(os.path.join(dirpath, fn))
        _vendor_index[key] = index
    out = []
    decl = re.compile(rf"^\s*(?:(?:abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+{re.escape(name)}\b")
    for full in _vendor_index[key].get(name, [])[:20]:
        try:
            with open(full, encoding="utf-8", errors="replace") as fh:
                for no, line in enumerate(fh, 1):
                    if decl.match(line):
                        out.append({"path": os.path.relpath(full, repo()["path"]), "line": no, "text": line.strip()[:240], "kind": "class", "vendor": True})
                        break
        except OSError:
            continue
    return out


def blame(req, query):
    ref, path = param(query, "ref"), param(query, "path")
    core.repo_file(repo(), path)
    start, end = int(param(query, "start", "0") or 0), int(param(query, "end", "0") or 0)
    sha = None if ref == WORKTREE else rev(ref)
    groups = []
    if start > 0 and end >= start:
        args = ["blame", "--porcelain", "-L", f"{start},{end}"] + ([sha] if sha else []) + ["--", path]
        out = g(*args, ok_codes=(0, 128))
        info, cur = {}, None
        for line in out.splitlines():
            m = re.match(r"^([0-9a-f]{40}) (\d+) (\d+)", line)
            if m:
                cur = m.group(1)
                info.setdefault(cur, {"sha": cur})
                lineno = int(m.group(3))
                if groups and groups[-1]["sha"] == cur and groups[-1]["end"] == lineno - 1:
                    groups[-1]["end"] = lineno
                else:
                    groups.append({"sha": cur, "start": lineno, "end": lineno})
            elif cur and " " in line and not line.startswith("\t"):
                k, _, v = line.partition(" ")
                if k in ("author", "author-time", "summary"):
                    info[cur][k] = v
        for gr in groups:
            i = info[gr["sha"]]
            gr.update({"author": i.get("author", ""), "date": int(i.get("author-time", 0)), "summary": i.get("summary", ""),
                       "uncommitted": gr["sha"].startswith("0000000")})
    fmt = "%H%x00%h%x00%an%x00%at%x00%s"
    hist = g("log", "--follow", "-n", "15", f"--format={fmt}", *([sha] if sha else []), "--", path, ok_codes=(0, 128))
    history = []
    for line in hist.splitlines():
        h, short, author, date, subject = line.split("\x00")
        history.append({"sha": h, "short": short, "author": author, "date": int(date), "subject": subject})
    req.send_json({"blame": groups, "history": history})


ANSI = re.compile(r"\x1b\[[0-9;]*m")


def moves(req, query):
    a, b = param(query, "from"), param(query, "to")
    a_sha = rev(a)
    to = [] if b == WORKTREE else [rev(b)]
    colors = ["-c", "color.diff.oldMoved=magenta", "-c", "color.diff.newMoved=cyan",
              "-c", "color.diff.oldMovedAlternative=magenta", "-c", "color.diff.newMovedAlternative=cyan",
              "-c", "color.diff.oldMovedDimmed=magenta", "-c", "color.diff.newMovedDimmed=cyan",
              "-c", "color.diff.oldMovedAlternativeDimmed=magenta", "-c", "color.diff.newMovedAlternativeDimmed=cyan"]
    out = core.git(repo()["path"], *colors, "diff", "--color=always", "--color-moved=blocks",
                   "--color-moved-ws=allow-indentation-change", "-U0", "-M", "--no-ext-diff", a_sha, *to)
    moved = {}  # path -> {"old": [(line, text)], "new": [...]}
    path = old_path = None
    o = n = 0
    for raw in out.splitlines():
        line = ANSI.sub("", raw)
        if line.startswith("diff --git"):
            path = old_path = None
            continue
        if line.startswith("--- "):
            old_path = None if line == "--- /dev/null" else line[6:]
            continue
        if line.startswith("+++ "):
            path = None if line == "+++ /dev/null" else line[6:]
            continue
        m = re.match(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", line)
        if m:
            o, n = int(m.group(1)), int(m.group(3))
            if m.group(2) == "0":
                o += 1
            if m.group(4) == "0":
                n += 1
            continue
        if not line or line[0] not in "+-":
            continue
        is_moved = "\x1b[35m" in raw or "\x1b[36m" in raw or ";35m" in raw or ";36m" in raw
        if line[0] == "-":
            if is_moved and (old_path or path):
                moved.setdefault(old_path or path, {"old": [], "new": []})["old"].append((o, line[1:]))
            o += 1
        else:
            if is_moved and path:
                moved.setdefault(path, {"old": [], "new": []})["new"].append((n, line[1:]))
            n += 1

    def blocks(lines):
        out_, cur = [], None
        for no, text in lines:
            if cur and no == cur["end"] + 1:
                cur["end"] = no; cur["text"].append(text.strip())
            else:
                cur = {"start": no, "end": no, "text": [text.strip()]}; out_.append(cur)
        return out_

    per_file = {p: {"old": blocks(v["old"]), "new": blocks(v["new"])} for p, v in moved.items()}
    # Pair each moved-out block with the moved-in block that has its first line (where it went / came from).
    index_new = [(p, b_) for p, v in per_file.items() for b_ in v["new"]]
    index_old = [(p, b_) for p, v in per_file.items() for b_ in v["old"]]

    def find(block, candidates):
        first = next((t for t in block["text"] if t), "")
        for p, b_ in candidates:
            if first and first in b_["text"]:
                return {"path": p, "line": b_["start"] + b_["text"].index(first)}
        return None

    result = {}
    for p, v in per_file.items():
        result[p] = {
            "old": [[b_["start"], b_["end"], find(b_, index_new)] for b_ in v["old"]],
            "new": [[b_["start"], b_["end"], find(b_, index_old)] for b_ in v["new"]],
        }
    req.send_json({"files": result})


# ---------------------------------------------------------------- checks + search
def changed_lines(a, b):
    """{path: {"added": [(line, text)], "removed": [(line, text)]}} of a diff, untracked files counted as added."""
    a_sha = rev(a) if a != EMPTY_TREE else a
    to = [] if b == WORKTREE else [rev(b)]
    out = g("diff", "-U0", "--no-color", "--no-ext-diff", "-M", a_sha, *to)
    files, path, o, n = {}, None, 0, 0
    for line in out.split("\n"):
        if line.startswith("diff --git"):
            path = None
        elif line.startswith("--- "):
            path = None if line == "--- /dev/null" else line[6:]
        elif line.startswith("+++ "):
            if line != "+++ /dev/null":
                path = line[6:]  # a deleted file keeps its old path
        elif line.startswith("@@"):
            m = re.match(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", line)
            o, n = int(m.group(1)) + (m.group(2) == "0"), int(m.group(3)) + (m.group(4) == "0")
        elif path and line[:1] == "+":
            files.setdefault(path, {"added": [], "removed": []})["added"].append((n, line[1:])); n += 1
        elif path and line[:1] == "-":
            files.setdefault(path, {"added": [], "removed": []})["removed"].append((o, line[1:])); o += 1
    if b == WORKTREE:
        root = Path(repo()["path"])
        for p in untracked_files():
            try:
                data = (root / p).read_bytes()
            except OSError:
                continue
            if is_binary(data) or len(data) > MAX_BLOB:
                continue
            files[p] = {"added": list(enumerate(data.decode("utf-8", errors="replace").split("\n"), 1)), "removed": []}
    return files


DEBUG_RE = re.compile(r"\b(dd|ddd|dump|var_dump|var_export|print_r|ray|die)\s*\(|->(dd|dump)\(\)|\bconsole\.(log|debug|dir|table)\s*\(|\bdebugger\s*;|\bLog::debug\(")
TODO_RE = re.compile(r"\b(TODO|FIXME|XXX|HACK)\b")
DESTRUCTIVE_RE = re.compile(r"(dropColumn|dropIfExists|Schema::drop\b|->drop\(|renameColumn|dropForeign|dropIndex|dropUnique|dropPrimary|->change\(\)|->truncate\(|\bDELETE\s+FROM|\bTRUNCATE\b|\bDROP\s+(TABLE|COLUMN|INDEX))", re.I)
RAW_SQL_RE = re.compile(r"DB::(statement|unprepared|delete|update)\(")
ARRAY_PARAM_RE = re.compile(r"(\bfunction\s+\w+\s*\(.*\barray\s+\$\w+)|(^\s*(public|protected|private)?\s*(readonly\s+)?(public|protected|private)?\s*(readonly\s+)?\??array\s+\$\w+\s*[,)=]?\s*$)")
TRANS_RE = re.compile(r"(?:\b__|\btrans|\btrans_choice|@lang|Lang::get)\(\s*(['\"])([^'\"\n]+?)\1")
COMMIT_RE = re.compile(r"^(improve|feature|fix-bug) \|\| [^|]+ \|\| .+")
BRANCH_RE = re.compile(r"^(improve|feature|fix-bug)/\d{4}-\d{2}-\d{2}_[a-z0-9_]+$")
COAUTHOR_RE = re.compile(r"Co-Authored-By:|Generated with \[?Claude", re.I)


def lang_locales(to):
    """Locale folders under lang/ (or resources/lang/) of the compared version."""
    for base in ("lang", "resources/lang"):
        if to == WORKTREE:
            d = Path(repo()["path"]) / base
            if d.is_dir():
                return base, sorted(p.name for p in d.iterdir() if p.is_dir() and p.name != "vendor")
        else:
            try:
                names = zsplit(g("ls-tree", "-z", "--name-only", rev(to), f"{base}/"))
            except core.HttpError:
                names = []
            dirs = sorted({n[len(base) + 1:].split("/")[0] for n in names if n.startswith(base + "/") and not n.endswith(".json")} - {"vendor", ""})
            if dirs:
                return base, dirs
    return None, []


def missing_translations(key, to, base, locales, cache):
    """Locales where a translation key looks missing (file.key -> lang/<loc>/file.php, text -> lang/<loc>.json)."""
    if "::" in key or not locales:
        return []
    missing = []
    for loc in locales:
        if " " in key or "." not in key:
            path, needle = f"{base}/{loc}.json", re.compile(r'"' + re.escape(key) + r'"\s*:')
        else:
            parts = key.split(".")
            path, needle = f"{base}/{loc}/{parts[0]}.php", re.compile(r"(['\"])" + re.escape(parts[-1]) + r"\1\s*=>")
        if path not in cache:
            data = read_version(to, path)
            cache[path] = data.decode("utf-8", errors="replace") if data else None
        if cache[path] is None or not needle.search(cache[path]):
            missing.append(loc)
    return missing


def checks(req, query):
    a, b = param(query, "from"), param(query, "to")
    head = param(query, "head")
    st = load_settings()
    out = []

    def add(category, severity, title, path=None, line=None, text=None, commit=None):
        out.append({"category": category, "severity": severity, "title": title, "path": path, "line": line,
                    "text": (text or "").strip()[:240] if text else None, "commit": commit})

    files = changed_lines(a, b)
    base, locales = lang_locales(b) if st["checkTranslations"] else (None, [])
    lang_cache, seen_keys = {}, set()
    for path, ch in sorted(files.items()):
        is_php = path.endswith(".php")
        is_code = bool(re.search(r"\.(php|js|mjs|ts|tsx|jsx|vue)$", path))
        is_migration = path.startswith("database/migrations/")
        down = None
        if is_migration and st["checkMigrations"]:
            add("migrations", "info", "Migration written, not run: run it yourself when ready", path, ch["added"][0][0] if ch["added"] else None)
            data = read_version(b, path)
            if data:
                # Dropping things in down() is what a rollback does: only up() is checked.
                down = next(((x["start"], x["end"]) for x in outline_of(data.decode("utf-8", errors="replace"), "php") if x["name"] == "down"), None)
        for no, text in ch["added"]:
            stripped = text.strip()
            if is_code and st["checkDebug"] and DEBUG_RE.search(text) and not stripped.startswith(("//", "*", "#")):
                add("debug", "warn", "Debug code left in", path, no, text)
            if st["checkTodo"] and TODO_RE.search(text):
                add("todo", "info", "New TODO / FIXME", path, no, text)
            in_down = down and down[0] <= no <= down[1]
            if is_migration and st["checkMigrations"] and not in_down and DESTRUCTIVE_RE.search(text):
                add("migrations", "warn", "Destructive migration step: data can be lost or locked", path, no, text)
            elif is_migration and st["checkMigrations"] and not in_down and RAW_SQL_RE.search(text):
                add("migrations", "info", "Raw SQL in a migration: check what it does and how long it locks the table", path, no, text)
            if is_php and st["checkRules"] and not is_migration and ARRAY_PARAM_RE.search(text) and "array $" in text:
                add("rules", "warn", "array parameter / property: structured data should be a DTO (DtoCollection for lists)", path, no, text)
            if st["checkTranslations"] and base:
                for m in TRANS_RE.finditer(text):
                    key = m.group(2)
                    # Keys built at runtime ('app.status_' . $x, "app.{$key}") cannot be checked.
                    dynamic = "$" in key or "{" in key or key.endswith(("_", ".", "-")) or text[m.end():].lstrip().startswith(".")
                    if dynamic or (path, key) in seen_keys:
                        continue
                    seen_keys.add((path, key))
                    miss = missing_translations(key, b, base, locales, lang_cache)
                    if miss:
                        add("translations", "warn", f"Translation '{key}' looks missing in: {', '.join(miss)}", path, no, text)

    if st["checkRules"]:
        if head and not re.fullmatch(r"[0-9a-f]{7,40}|HEAD", head) and "/" in head and not head.startswith("origin/") \
                and not BRANCH_RE.match(head):
            add("rules", "info", f"Branch name '{head}' does not follow <improve|feature|fix-bug>/<date>_<description>")
        lf, lt = param(query, "logFrom"), param(query, "logTo")
        if lf and lt:
            log = g("log", "--no-merges", "--format=%x1e%H%x00%h%x00%s%x00%B", f"--max-count={MAX_COMMITS}", f"{rev(lf)}..{rev(lt)}")
            for chunk in log.split("\x1e")[1:]:
                sha, short, subject, body = chunk.split("\x00", 3)
                if not COMMIT_RE.match(subject):
                    add("rules", "info", f"Commit {short}: message does not follow '<improve|feature|fix-bug> || <area> || <description>'", text=subject, commit=sha)
                if COAUTHOR_RE.search(body):
                    add("rules", "warn", f"Commit {short}: has a Co-Authored-By / 'Generated with Claude' line", text=subject, commit=sha)
    req.send_json({"checks": out})


def search(req, query):
    a, b, text = param(query, "from"), param(query, "to"), param(query, "q")
    side = param(query, "side", "both")
    if len(text) < 2:
        raise core.HttpError("type at least 2 characters")
    needle = text.lower()
    results = []
    for path, ch in sorted(changed_lines(a, b).items()):
        for kind in ("added", "removed"):
            if side not in ("both", kind):
                continue
            for no, line in ch[kind]:
                if needle in line.lower():
                    results.append({"path": path, "line": no, "side": "new" if kind == "added" else "old", "text": line.strip()[:300]})
    req.send_json({"q": text, "total": len(results), "results": results[:500]})


# ---------------------------------------------------------------- open in IDE / browser
EDITORS = {
    "code": ("VS Code", lambda f, l: ["code", "-g", f"{f}:{l}"]),
    "cursor": ("Cursor", lambda f, l: ["cursor", "-g", f"{f}:{l}"]),
    "phpstorm": ("PhpStorm", lambda f, l: ["phpstorm", "--line", str(l), f]),
    "zed": ("Zed", lambda f, l: ["zed", f"{f}:{l}"]),
    "subl": ("Sublime Text", lambda f, l: ["subl", f"{f}:{l}"]),
}
BROWSERS = {"google-chrome": "Google Chrome", "chromium": "Chromium", "firefox": "Firefox", "microsoft-edge": "Microsoft Edge",
            "brave-browser": "Brave", "vivaldi": "Vivaldi", "opera": "Opera"}


def tools(req, query):
    req.send_json({
        "editors": [{"id": k, "label": v[0], "available": bool(shutil.which(k))} for k, v in EDITORS.items()],
        "browsers": [{"id": k, "label": v, "available": bool(shutil.which(k))} for k, v in BROWSERS.items()],
    })


def launch(cmd):
    if not shutil.which(cmd[0]):
        raise core.HttpError(f"'{cmd[0]}' is not installed or not on the PATH: change it in settings")
    subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True, env={k: v for k, v in os.environ.items() if not k.startswith("GIT_")})


def from_template(template, values):
    parts = shlex.split(template or "")
    if not parts:
        raise core.HttpError("the custom command in settings is empty")
    return [p.format(**values) for p in parts]


def open_file(req, query):
    b = req.json_body()
    if req.command != "POST":
        raise core.HttpError("POST only", 405)
    st = load_settings()
    if not st["ide"]:
        raise core.HttpError("pick your IDE in settings first", 409)
    f = str(core.repo_file(repo(), b.get("path", "")))
    line = max(1, int(b.get("line") or 1))
    cmd = from_template(st["ideCommand"], {"file": f, "line": line}) if st["ide"] == "custom" else EDITORS[st["ide"]][1](f, line)
    launch(cmd)
    req.send_json({"ok": True})


def open_url(req, query):
    b = req.json_body()
    url = b.get("url", "")
    if not re.match(r"^https?://", url):
        raise core.HttpError("only http(s) links can be opened")
    st = load_settings()
    if not st["browser"] or st["browser"] == "this":
        raise core.HttpError("no browser picked in settings", 409)
    cmd = from_template(st["browserCommand"], {"url": url}) if st["browser"] == "custom" else [st["browser"], url]
    launch(cmd)
    req.send_json({"ok": True})


ROUTES = {
    "folds": folds, "region-marks": region_marks, "region-mark": region_mark, "checks": checks, "search": search, "tools": tools, "open-file": open_file, "open-url": open_url,
    "outline": outline, "usages": usages, "definition": definition, "blame": blame, "moves": moves,
    "notes": notes, "note": note, "note-update": note_update, "note-delete": note_delete,
    "refs": refs, "compare": compare, "commit": commit, "diff": diff, "blob": blob, "since": since,
    "mark": mark, "mark-many": mark_many, "reviews": reviews, "review": review, "settings": settings,
}
