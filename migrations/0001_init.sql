-- Dev Tools core database (data/devtools.db): installed apps and the repo list.

CREATE TABLE apps (
    id           TEXT PRIMARY KEY,           -- folder name in apps/
    version      TEXT NOT NULL,              -- installed version folder (v1, v2, ...)
    pinned       INTEGER NOT NULL DEFAULT 0, -- pinned apps come first on the home page
    installed_at TEXT NOT NULL,
    upgraded_at  TEXT
);

CREATE TABLE repos (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    path     TEXT NOT NULL UNIQUE,
    position INTEGER NOT NULL
);

CREATE TABLE settings (
    key   TEXT PRIMARY KEY,                  -- active_repo
    value TEXT
);
