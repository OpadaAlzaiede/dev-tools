"""Shared helpers for DevTools and its apps: SQLite databases and migrations, app versions,
read-only git, the repo list.

Apps import it as `import core` (server.py puts DevTools/ on sys.path).

Data: each app keeps its data in apps/<id>/data/ (core.app_data(__file__)): records in app.db
(core.db(__file__)), big content as files next to it. DevTools/data/devtools.db holds what all apps
share: the installed version and pin of every app, and the repo list. All of it is git-ignored and
never served to the browser.

Versions: an app's code lives in apps/<id>/<version>/ (v1, v2, ...), each a complete copy with its own
manifest.json and migrations/. Every version of an app shares apps/<id>/data/. You run the version
you installed until you upgrade, so pulling a new version never changes your app by surprise.

Migrations: <version>/migrations/NNNN_name.sql, or NNNN_name.py with up(con, data_dir) and an
optional after(data_dir) that runs once the migration is committed (rename imported files there). Each version
lists all the migrations it needs (a new version starts as a copy of the last one); the ones already
in the database's migrations table are skipped. Never edit a migration that shipped: add a new one.

Repos: the repo list is in devtools.db; each repo's git worktrees are listed under it automatically.
The list starts empty; once it has repos, exactly one is active and every app reads from
core.active_repo().
"""

import importlib.util
import json
import os
import re
import sqlite3
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKSPACE = HERE.parent
APPS_DIR = HERE / "apps"
DATA = HERE / "data"  # shared by all apps (devtools.db); an app's own data is in app_data()
CORE_DB = DATA / "devtools.db"
CORE_MIGRATIONS = HERE / "migrations"
VERSION_RE = re.compile(r"^v(\d+)$")



class HttpError(Exception):
    """An error with an HTTP status, answered as {"error": message}."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- data
def app_data(api_file):
    """The data folder of the app whose code file is `api_file` (pass __file__): apps/<id>/data/,
    shared by every version of the app."""
    return Path(api_file).resolve().parent.parent / "data"


def read_json(path, default):
    """A JSON file, or `default` when it does not exist (for migrations importing old files)."""
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def write_json(path, data):
    """Write a JSON file atomically (a crash never leaves a half-written file)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _connect(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=15)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode = WAL")
    con.execute("PRAGMA foreign_keys = ON")
    return con


def _db_path(where):
    """devtools.db for None, app.db of the app for its code file (__file__), or a Path to a .db file."""
    if where is None:
        return CORE_DB
    p = Path(where)
    return p if p.suffix == ".db" else app_data(p) / "app.db"


@contextmanager
def db(where=None, write=False):
    """A connection to an app's database (pass __file__), committed when the block ends and rolled
    back on an error. write=True takes the write lock at once, for read-change-write blocks.

        with core.db(__file__) as con:
            rows = con.execute("SELECT * FROM notes WHERE review = ?", (key,)).fetchall()
    """
    con = _connect(_db_path(where))
    try:
        with con:
            if write:
                con.execute("BEGIN IMMEDIATE")
            yield con
    finally:
        con.close()


def rows(cursor):
    """Rows as plain dicts (ready for JSON)."""
    return [dict(r) for r in cursor.fetchall()]


def now():
    return time.strftime("%Y-%m-%d %H:%M:%S")


# ---------------------------------------------------------------- migrations
def _migration_files(folder):
    folder = Path(folder)
    if not folder.is_dir():
        return []
    return sorted(p for p in folder.iterdir() if re.match(r"^\d{4}_\w+\.(sql|py)$", p.name))


def _done(con):
    con.execute("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, version TEXT NOT NULL, ran_at TEXT NOT NULL)")
    return {r[0] for r in con.execute("SELECT name FROM migrations")}


def pending_migrations(db_file, folder):
    """Names of the migrations in `folder` that the database has not run yet."""
    con = _connect(Path(db_file))
    try:
        done = _done(con)
        con.commit()
    finally:
        con.close()
    return [p.name for p in _migration_files(folder) if p.stem not in done]


def migrate(db_file, folder, version="", data_dir=None):
    """Run the pending migrations of `folder` on `db_file`, each in its own transaction. Returns the
    names that ran."""
    db_file = Path(db_file)
    data_dir = Path(data_dir) if data_dir else db_file.parent
    ran = []
    con = _connect(db_file)
    con.isolation_level = None  # transactions are explicit below
    try:
        done = _done(con)
        for f in _migration_files(folder):
            if f.stem in done:
                continue
            module = None
            try:
                con.execute("BEGIN IMMEDIATE")
                if f.suffix == ".sql":
                    for statement in _sql_statements(f.read_text(encoding="utf-8")):
                        con.execute(statement)
                else:
                    spec = importlib.util.spec_from_file_location(f"migration_{f.stem}", f)
                    module = importlib.util.module_from_spec(spec)
                    spec.loader.exec_module(module)
                    module.up(con, data_dir)
                con.execute("INSERT INTO migrations (name, version, ran_at) VALUES (?, ?, ?)", (f.stem, version, now()))
                con.execute("COMMIT")
            except Exception as e:
                con.execute("ROLLBACK")
                raise HttpError(f"migration {f.name} failed: {e}", 500)
            if module and hasattr(module, "after"):
                module.after(data_dir)  # file work that must wait for the commit (e.g. renaming an imported file)
            ran.append(f.stem)
    finally:
        con.close()
    return ran


def _sql_statements(text):
    """Split a .sql file into statements (keeps triggers' BEGIN ... END together)."""
    out, buf = [], ""
    for line in text.splitlines(keepends=True):
        if line.strip().startswith("--") and not buf.strip():
            continue
        buf += line
        if sqlite3.complete_statement(buf):
            if buf.strip():
                out.append(buf.strip())
            buf = ""
    if buf.strip():
        out.append(buf.strip())
    return out


def core_db_ready():
    """Run the core migrations (devtools.db) once per start."""
    migrate(CORE_DB, CORE_MIGRATIONS, "core", DATA)


# ---------------------------------------------------------------- app versions
def _version_key(name):
    m = VERSION_RE.match(name)
    return int(m.group(1)) if m else -1


def app_versions(app_id):
    """The versions found in apps/<id>/ (v1, v2, ...), oldest first."""
    folder = APPS_DIR / app_id
    found = [p.name for p in folder.iterdir() if p.is_dir() and VERSION_RE.match(p.name) and (p / "manifest.json").is_file()] if folder.is_dir() else []
    return sorted(found, key=_version_key)


def version_manifest(app_id, version):
    return json.loads((APPS_DIR / app_id / version / "manifest.json").read_text(encoding="utf-8"))


def installed_apps():
    """{app id: {"version", "pinned", "installed_at", "upgraded_at"}} from devtools.db."""
    with db() as con:
        return {r["id"]: dict(r) for r in con.execute("SELECT * FROM apps")}


def install_app(app_id, version):
    """Run the version's migrations on the app's database and record it as installed (first start
    of a new app, or an upgrade)."""
    versions = app_versions(app_id)
    if version not in versions:
        raise HttpError(f"{app_id} has no version {version}", 404)
    current = installed_apps().get(app_id)
    if current and _version_key(version) < _version_key(current["version"]):
        raise HttpError(f"{app_id} is on {current['version']}: going back to {version} is not possible (its database is newer)")
    folder = APPS_DIR / app_id / version
    migrate(app_data(folder / "api.py") / "app.db", folder / "migrations", version)
    with db(write=True) as con:
        if current:
            con.execute("UPDATE apps SET version = ?, upgraded_at = ? WHERE id = ?", (version, now(), app_id))
        else:
            con.execute("INSERT INTO apps (id, version, pinned, installed_at) VALUES (?, ?, 0, ?)", (app_id, version, now()))


def order_apps(app_ids):
    """Save your order of the apps: `app_ids` from first to last."""
    with db(write=True) as con:
        for i, app_id in enumerate(app_ids):
            con.execute("UPDATE apps SET position = ? WHERE id = ?", (i, app_id))


def app_sort_key(app):
    """Pinned first, then your order, then the manifest's order for apps you never moved."""
    position = app.get("position")
    return (not app.get("pinned"), position if position is not None else 10_000 + app.get("order", 100), app.get("name", ""))


def pin_app(app_id, pinned):
    with db(write=True) as con:
        if not con.execute("UPDATE apps SET pinned = ? WHERE id = ?", (1 if pinned else 0, app_id)).rowcount:
            raise HttpError("unknown app", 404)


# ---------------------------------------------------------------- git (read only)
class GitError(HttpError):
    pass


GIT_ENV = {
    **os.environ,
    "GIT_OPTIONAL_LOCKS": "0",   # never refresh the index as a side effect (git status / diff)
    "GIT_TERMINAL_PROMPT": "0",
    "GIT_PAGER": "cat",
    "LC_ALL": "C",
}


def git(cwd, *args, ok_codes=(0,), input=None, raw=False, timeout=60):
    """Run a git command and return its output. Only read commands are ever passed here."""
    cmd = ["git", "-c", "core.quotepath=off", "-c", "color.ui=false", *args]
    try:
        r = subprocess.run(cmd, cwd=cwd, input=input, capture_output=True, timeout=timeout, env=GIT_ENV)
    except FileNotFoundError:
        raise GitError("git is not installed", 500)
    except subprocess.TimeoutExpired:
        raise GitError(f"git {args[0]} took too long", 504)
    if r.returncode not in ok_codes:
        msg = r.stderr.decode("utf-8", errors="replace").strip() or f"git {args[0]} failed"
        raise GitError(msg.splitlines()[-1] if msg else msg)
    return r.stdout if raw else r.stdout.decode("utf-8", errors="replace")


# ---------------------------------------------------------------- repos
def repo_config():
    with db() as con:
        repos = rows(con.execute("SELECT id, name, path FROM repos ORDER BY position, rowid"))
        active = con.execute("SELECT value FROM settings WHERE key = 'active_repo'").fetchone()
    return {"repos": repos, "active": active[0] if active else None}


def _set_active(con, repo_id):
    con.execute("INSERT INTO settings (key, value) VALUES ('active_repo', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", (repo_id,))


def _current_branch(path):
    try:
        return git(path, "branch", "--show-current").strip() or None
    except HttpError:
        return None


def _worktrees(repo):
    """Extra worktrees of a repo (the main checkout itself is the repo entry)."""
    try:
        out = git(repo["path"], "worktree", "list", "--porcelain")
    except HttpError:
        return []
    main = Path(repo["path"]).resolve()
    result, cur = [], {}
    for line in out.splitlines() + [""]:
        if line:
            key, _, val = line.partition(" ")
            cur[key] = val or True
            continue
        if cur:
            p = Path(str(cur.get("worktree", ""))).resolve()
            if p != main and p.is_dir():
                branch = str(cur.get("branch", "")).removeprefix("refs/heads/") or None
                result.append({
                    "id": f"{repo['id']}@{p.name}",
                    "name": p.name,
                    "path": str(p),
                    "parent": repo["id"],
                    "branch": branch,
                    "detached": "detached" in cur,
                    "exists": True,
                })
        cur = {}
    return result


def all_repos():
    out = []
    for r in repo_config()["repos"]:
        exists = Path(r["path"]).is_dir()
        out.append({**r, "parent": None, "exists": exists, "branch": _current_branch(r["path"]) if exists else None})
        if exists:
            out += _worktrees(r)
    return out


def active_repo():
    repos = all_repos()
    active = repo_config().get("active")
    for r in repos:
        if r["id"] == active and r["exists"]:
            return r
    usable = [r for r in repos if r["exists"]]
    if not usable:
        raise HttpError("no repo yet: add one with the repo switcher on the Dev Tools home page", 409)
    return usable[0]


def repos_payload():
    repos = all_repos()
    usable = [r for r in repos if r["exists"]]
    active = repo_config().get("active")
    if not any(r["id"] == active for r in usable):
        active = usable[0]["id"] if usable else None
    return {"active": active, "repos": repos}


def set_active(repo_id):
    if not any(r["id"] == repo_id and r["exists"] for r in all_repos()):
        raise HttpError("unknown repo", 404)
    with db(write=True) as con:
        _set_active(con, repo_id)
    return repos_payload()


def _slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "repo"


def add_repo(path, name=None):
    p = Path(os.path.expanduser((path or "").strip()))
    if not p.is_absolute():
        p = (WORKSPACE / p)
    if not p.is_dir():
        raise HttpError(f"folder not found: {p}")
    try:
        top = Path(git(p, "rev-parse", "--show-toplevel").strip()).resolve()
    except HttpError:
        raise HttpError(f"not a git repository: {p}")

    with db(write=True) as con:
        if any(Path(r["path"]).resolve() == top for r in con.execute("SELECT path FROM repos")):
            raise HttpError("this repo is already in the list")
        base = _slug(name or top.name)
        ids = {r[0] for r in con.execute("SELECT id FROM repos")}
        rid, n = base, 2
        while rid in ids:
            rid, n = f"{base}-{n}", n + 1
        position = con.execute("SELECT COALESCE(MAX(position), 0) + 1 FROM repos").fetchone()[0]
        con.execute("INSERT INTO repos (id, name, path, position) VALUES (?, ?, ?, ?)", (rid, (name or top.name).strip(), str(top), position))
        _set_active(con, rid)
    return repos_payload()


def remove_repo(repo_id):
    with db(write=True) as con:
        if not con.execute("DELETE FROM repos WHERE id = ?", (repo_id,)).rowcount:
            raise HttpError("only a repo you added can be removed (worktrees disappear with their repo)", 404)
        active = con.execute("SELECT value FROM settings WHERE key = 'active_repo'").fetchone()
        if active and (active[0] or "").split("@")[0] == repo_id:
            first = con.execute("SELECT id FROM repos ORDER BY position, rowid LIMIT 1").fetchone()
            _set_active(con, first[0] if first else None)
    return repos_payload()


def repo_file(repo, rel):
    """A path inside the repo for a repo-relative path, refusing anything outside it."""
    root = Path(repo["path"]).resolve()
    if not rel or rel.startswith("/") or "\x00" in rel:
        raise HttpError("bad path")
    p = (root / rel).resolve()
    try:
        p.relative_to(root)
    except ValueError:
        raise HttpError("path outside the repo")
    return p
