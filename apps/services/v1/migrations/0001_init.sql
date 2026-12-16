-- A service: a shell command run in a folder. `position` is the order of the list.
CREATE TABLE services (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    cwd      TEXT NOT NULL DEFAULT '',
    kind     TEXT NOT NULL CHECK (kind IN ('process', 'detached')),
    start    TEXT NOT NULL DEFAULT '',
    stop     TEXT NOT NULL DEFAULT '',
    logs     TEXT NOT NULL DEFAULT '',
    port     INTEGER,
    url      TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
);

-- The extra one-off commands of a service (config:clear, docker compose ps, ...), in order.
CREATE TABLE actions (
    service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    position   INTEGER NOT NULL,
    name       TEXT NOT NULL,
    cmd        TEXT NOT NULL,
    PRIMARY KEY (service_id, position)
);

-- Pid of each running process service, so it survives a Dev Tools restart.
CREATE TABLE processes (
    service_id TEXT PRIMARY KEY,
    pid        INTEGER NOT NULL,
    since      REAL NOT NULL
);
