"""Services API, mounted under /services/api/.

Start, stop and watch the projects of the workspace (an app, its database, a queue worker, ...). Each service is a
shell command run in a folder; its config lives in apps/services/data/app.db and the
output of every command it runs goes to apps/services/data/logs/<id>.log.

Two kinds of service:
    process    the start command keeps running (npm run dev, php artisan queue:work): Dev Tools owns
               the process and Stop kills its process group
    detached   the start command starts something and exits (docker compose up -d): Stop runs the
               stop command; status comes from the port

    GET  list                         services with status (running | starting | stopped | failed)
    GET  log?id&offset                new log text since offset (byte), for polling
    GET  logs?id                      output of the service's own logs command (docker compose logs)
    POST start {id} / stop {id} / restart {id}
    POST action {id, index}           run one of the service's extra commands (config:clear ...)
    POST clear-log {id}
    POST save {service}               add (no id) or update a service
    POST delete {id} / POST move {id, dir}

Commands run with the user's shell, so POSTs only come from Dev Tools pages (JSON + same origin).
"""

import os
import re
import signal
import socket
import subprocess
import threading
import time
from pathlib import Path

import core

DATA = core.app_data(__file__)
LOGS = DATA / "logs"
MAX_READ = 256 * 1024

_procs = {}   # service id -> Popen of its current command (start / stop / action)
_lock = threading.RLock()


def _service(row, actions):
    return {**{k: row[k] for k in ("id", "name", "cwd", "kind", "start", "stop", "logs", "port", "url")},
            "actions": [{"name": a["name"], "cmd": a["cmd"]} for a in actions]}


def _services(sid=None):
    """The services in list order (or just `sid`), shaped like the JSON the page expects."""
    with core.db(__file__) as con:
        found = con.execute("SELECT * FROM services WHERE (? IS NULL OR id = ?) ORDER BY position", (sid, sid)).fetchall()
        acts = con.execute("SELECT * FROM actions ORDER BY service_id, position").fetchall()
    return [_service(r, [a for a in acts if a["service_id"] == r["id"]]) for r in found]


def _find(sid):
    found = _services(sid) if sid else []
    if not found:
        raise core.HttpError("unknown service", 404)
    return found[0]


def _guard(req):
    """Only Dev Tools pages may run commands: a JSON body (cross-site forms can't send one
    without a preflight this server never answers) and no foreign Origin."""
    ctype = (req.headers.get("Content-Type") or "").split(";")[0].strip()
    origin = req.headers.get("Origin")
    host = req.headers.get("Host") or ""
    if ctype != "application/json" or (origin and re.sub(r"^https?://", "", origin) != host):
        raise core.HttpError("refused: not from a Dev Tools page", 403)
    return req.json_body()


# ---------------------------------------------------------------- logs
def _log_path(sid):
    LOGS.mkdir(parents=True, exist_ok=True)
    return LOGS / f"{re.sub(r'[^a-z0-9-]', '', sid)}.log"


def _log(sid, text):
    with open(_log_path(sid), "a", encoding="utf-8") as f:
        f.write(text)


def _stamp(sid, what):
    _log(sid, f"\n\x1b[2m── {time.strftime('%H:%M:%S')}  {what}\x1b[0m\n")


# ---------------------------------------------------------------- processes
def _alive(pid):
    if not pid:
        return False
    try:
        os.kill(pid, 0)
    except (ProcessLookupError, PermissionError):
        return False
    try:  # a zombie still answers kill(0)
        return Path(f"/proc/{pid}/stat").read_text().split(") ")[-1][0] != "Z"
    except OSError:
        return True


def _pid(sid):
    with core.db(__file__) as con:
        row = con.execute("SELECT pid FROM processes WHERE service_id = ?", (sid,)).fetchone()
    return row["pid"] if row else None


def _set_state(sid, value):
    with core.db(__file__, write=True) as con:
        if value:
            con.execute("INSERT OR REPLACE INTO processes (service_id, pid, since) VALUES (?, ?, ?)",
                        (sid, value["pid"], value["since"]))
        else:
            con.execute("DELETE FROM processes WHERE service_id = ?", (sid,))


def _run(service, cmd, label, keep=False):
    """Run cmd in the service folder in its own process group, output to the service log.
    keep: it is the service itself (kind process), remember its pid."""
    sid = service["id"]
    cwd = os.path.expanduser(service.get("cwd") or str(core.WORKSPACE))
    if not Path(cwd).is_dir():
        raise core.HttpError(f"folder not found: {cwd}")
    _stamp(sid, f"{label}: {cmd}")
    log = open(_log_path(sid), "ab")
    env = {**os.environ, "FORCE_COLOR": "1", "PYTHONUNBUFFERED": "1"}
    proc = subprocess.Popen(["bash", "-lc", cmd], cwd=cwd, stdout=log, stderr=subprocess.STDOUT,
                            stdin=subprocess.DEVNULL, start_new_session=True, env=env)
    log.close()
    with _lock:
        _procs[sid] = {"proc": proc, "label": label, "keep": keep}
    if keep:
        _set_state(sid, {"pid": proc.pid, "since": time.time()})

    def wait():
        code = proc.wait()
        _stamp(sid, f"{label} finished with exit code {code}")
        with _lock:
            if _procs.get(sid, {}).get("proc") is proc:
                _procs[sid]["code"] = code
        if keep:
            _set_state(sid, None)
    threading.Thread(target=wait, daemon=True).start()
    return proc


def _kill_group(pid, sid):
    try:
        os.killpg(pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    for _ in range(50):
        if not _alive(pid):
            return
        time.sleep(0.1)
    _stamp(sid, "still running after 5 s, killing it")
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def _port_open(port):
    if not port:
        return None
    try:
        with socket.create_connection(("127.0.0.1", int(port)), timeout=0.3):
            return True
    except OSError:
        return False


def _status(s):
    with _lock:
        job = _procs.get(s["id"])
    running_job = bool(job and job["proc"].poll() is None)
    port = _port_open(s.get("port"))
    pid = _pid(s["id"]) if s.get("kind") == "process" else None
    pid_alive = _alive(pid)
    if s.get("kind") == "process":
        status = "running" if pid_alive and port is not False else "starting" if pid_alive else "stopped"
    elif port is not None:
        status = "running" if port else "starting" if running_job and job["label"] == "start" else "stopped"
    else:
        status = "busy" if running_job else "unknown"
    if status == "stopped" and job and not running_job and job.get("code") not in (None, 0, -15, 143) and job["label"] == "start":
        status = "failed"
    return {
        "status": status,
        "port_open": port,
        "pid": pid if pid_alive else None,
        "job": job["label"] if running_job else None,
        "log_size": _log_path(s["id"]).stat().st_size if _log_path(s["id"]).exists() else 0,
    }


# ---------------------------------------------------------------- routes
def list_services(req, query):
    req.send_json({"services": [{**s, **_status(s)} for s in _services()]})


def read_log(req, query):
    sid = query.get("id", [""])[0]
    _find(sid)
    path = _log_path(sid)
    size = path.stat().st_size if path.exists() else 0
    offset = int(query.get("offset", ["-1"])[0] or -1)
    if offset < 0 or offset > size:  # first read (or the log was cleared): the tail
        offset = max(0, size - MAX_READ)
    with open(path, "rb") if path.exists() else open(os.devnull, "rb") as f:
        f.seek(offset)
        data = f.read(MAX_READ)
    req.send_json({"text": data.decode("utf-8", errors="replace"), "offset": offset + len(data), "size": size})


def service_logs(req, query):
    s = _find(query.get("id", [""])[0])
    if not s.get("logs"):
        raise core.HttpError("this service has no logs command")
    try:
        r = subprocess.run(["bash", "-lc", s["logs"]], cwd=os.path.expanduser(s["cwd"]), capture_output=True, timeout=20)
    except subprocess.TimeoutExpired:
        raise core.HttpError("the logs command took more than 20 s (use --tail, not -f)", 504)
    req.send_json({"text": (r.stdout + r.stderr).decode("utf-8", errors="replace"), "code": r.returncode})


def start(req, query):
    s = _find(_guard(req).get("id"))
    req.send_json(_start(s))


def _start(s):
    if not s.get("start"):
        raise core.HttpError("this service has no start command")
    st = _status(s)
    if st["status"] in ("running", "starting") or st["job"]:
        raise core.HttpError(f"{s['name']} is already {st['job'] or st['status']}")
    _run(s, s["start"], "start", keep=s.get("kind") == "process")
    time.sleep(0.3)
    return {**s, **_status(s)}


def stop(req, query):
    s = _find(_guard(req).get("id"))
    req.send_json(_stop(s))


def _stop(s, wait=False):
    sid = s["id"]
    with _lock:
        job = _procs.get(sid)
    if job and job["proc"].poll() is None and not job["keep"]:
        _stamp(sid, f"stopping {job['label']}")
        _kill_group(job["proc"].pid, sid)
    if s.get("kind") == "process":
        pid = _pid(sid)
        if _alive(pid):
            _stamp(sid, f"stop: SIGTERM to process group {pid}")
            _kill_group(pid, sid)
        _set_state(sid, None)
        if s.get("stop"):
            _run(s, s["stop"], "stop")
    elif s.get("stop"):
        proc = _run(s, s["stop"], "stop")
        if wait:
            proc.wait(timeout=120)
    else:
        raise core.HttpError("this service has no stop command")
    time.sleep(0.3)
    return {**s, **_status(s)}


def restart(req, query):
    s = _find(_guard(req).get("id"))
    _stop(s, wait=True)
    req.send_json(_start(s))


def action(req, query):
    body = _guard(req)
    s = _find(body.get("id"))
    try:
        a = s.get("actions", [])[int(body.get("index"))]
    except (TypeError, ValueError, IndexError):
        raise core.HttpError("unknown action", 404)
    with _lock:
        job = _procs.get(s["id"])
    if job and job["proc"].poll() is None and not job["keep"]:
        raise core.HttpError(f"wait for {job['label']} to finish")
    _run(s, a["cmd"], a["name"])
    req.send_json({**s, **_status(s)})


def clear_log(req, query):
    sid = _guard(req).get("id")
    _find(sid)
    _log_path(sid).write_text("")
    req.send_json({"ok": True})


FIELDS = ("name", "cwd", "kind", "start", "stop", "logs", "url")


def save(req, query):
    body = _guard(req).get("service") or {}
    if not str(body.get("name", "")).strip():
        raise core.HttpError("a service needs a name")
    if body.get("kind") not in ("process", "detached"):
        raise core.HttpError("kind is process or detached")
    clean = {k: str(body.get(k) or "").strip() for k in FIELDS}
    try:
        clean["port"] = int(body["port"]) if str(body.get("port") or "").strip() else None
    except ValueError:
        raise core.HttpError("port must be a number")
    clean["actions"] = [{"name": str(a.get("name", "")).strip(), "cmd": str(a.get("cmd", "")).strip()}
                        for a in body.get("actions") or [] if str(a.get("cmd", "")).strip()]
    for a in clean["actions"]:
        a["name"] = a["name"] or a["cmd"][:30]
    cwd = Path(os.path.expanduser(clean["cwd"] or "."))
    clean["cwd"] = str(cwd if cwd.is_absolute() else core.WORKSPACE / cwd)

    with core.db(__file__, write=True) as con:
        if body.get("id"):
            sid = body["id"]
            if not con.execute("SELECT 1 FROM services WHERE id = ?", (sid,)).fetchone():
                raise core.HttpError("unknown service", 404)
            con.execute("UPDATE services SET name = ?, cwd = ?, kind = ?, start = ?, stop = ?, logs = ?, url = ?, port = ? WHERE id = ?",
                        (*(clean[k] for k in FIELDS), clean["port"], sid))
            con.execute("DELETE FROM actions WHERE service_id = ?", (sid,))
        else:
            base = re.sub(r"[^a-z0-9]+", "-", clean["name"].lower()).strip("-") or "service"
            ids = {r["id"] for r in con.execute("SELECT id FROM services")}
            sid, n = base, 2
            while sid in ids:
                sid, n = f"{base}-{n}", n + 1
            con.execute("INSERT INTO services (id, name, cwd, kind, start, stop, logs, url, port, position)"
                        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position) + 1, 0) FROM services))",
                        (sid, *(clean[k] for k in FIELDS), clean["port"]))
        con.executemany("INSERT INTO actions (service_id, position, name, cmd) VALUES (?, ?, ?, ?)",
                        [(sid, i, a["name"], a["cmd"]) for i, a in enumerate(clean["actions"])])
    s = _find(sid)
    req.send_json({**s, **_status(s)})


def delete(req, query):
    sid = _guard(req).get("id")
    s = _find(sid)
    if _status(s)["status"] in ("running", "starting"):
        raise core.HttpError("stop it first")
    with core.db(__file__, write=True) as con:
        con.execute("DELETE FROM services WHERE id = ?", (sid,))
        con.execute("DELETE FROM processes WHERE service_id = ?", (sid,))
    _log_path(sid).unlink(missing_ok=True)
    req.send_json({"ok": True})


def move(req, query):
    body = _guard(req)

    with core.db(__file__, write=True) as con:
        ids = [r["id"] for r in con.execute("SELECT id FROM services ORDER BY position")]
        i = ids.index(body.get("id")) if body.get("id") in ids else None
        j = (i or 0) + (1 if body.get("dir") == "down" else -1)
        if i is not None and 0 <= j < len(ids):
            ids[i], ids[j] = ids[j], ids[i]
            con.executemany("UPDATE services SET position = ? WHERE id = ?", [(n, sid) for n, sid in enumerate(ids)])
    req.send_json({"ok": True})


ROUTES = {
    "list": list_services, "log": read_log, "logs": service_logs,
    "start": start, "stop": stop, "restart": restart, "action": action, "clear-log": clear_log,
    "save": save, "delete": delete, "move": move,
}
