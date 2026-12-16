-- Settings of the app: one row per setting, the value JSON-encoded (true, 13, "split", ...).
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- One review per repo + branch. key = "<repo id>::<branch>"; created / updated are unix seconds.
CREATE TABLE reviews (
    key       TEXT PRIMARY KEY,
    repo      TEXT NOT NULL,
    repo_name TEXT NOT NULL DEFAULT '',
    head      TEXT NOT NULL,
    name      TEXT NOT NULL,
    created   INTEGER NOT NULL,
    updated   INTEGER NOT NULL,
    archived  INTEGER NOT NULL DEFAULT 0
);

-- A file marked finished: track "all" (the whole branch, commit_sha = '') or "commit" (commit_sha is the
-- commit, or UNCOMMITTED). hash = version of the file when marked (its snapshot is in data/snapshots/).
CREATE TABLE file_marks (
    review_key TEXT NOT NULL REFERENCES reviews(key) ON DELETE CASCADE,
    track      TEXT NOT NULL CHECK (track IN ('all', 'commit')),
    commit_sha TEXT NOT NULL DEFAULT '',
    path       TEXT NOT NULL,
    hash       TEXT NOT NULL,
    at         INTEGER NOT NULL,
    PRIMARY KEY (review_key, track, commit_sha, path)
);
CREATE INDEX file_marks_review ON file_marks (review_key);

-- A block (function, class, ...) of a file marked reviewed. label + line find the block again later,
-- hash is the content when marked. id keeps the order of marking.
CREATE TABLE block_marks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    review_key TEXT NOT NULL REFERENCES reviews(key) ON DELETE CASCADE,
    track      TEXT NOT NULL,
    commit_sha TEXT NOT NULL DEFAULT '',
    path       TEXT NOT NULL,
    label      TEXT NOT NULL,
    line       INTEGER NOT NULL,
    size       INTEGER NOT NULL,
    hash       TEXT NOT NULL,
    kind       TEXT NOT NULL,
    at         INTEGER NOT NULL
);
CREATE INDEX block_marks_review ON block_marks (review_key, track, commit_sha);

-- A review note on a line (or lines) of a file. type: question | issue | suggestion | nit.
-- side: "new" or "old" version of the file; ref: the commit (or WORKTREE) the line numbers refer to.
-- anchor: JSON {lines, before, after}, the code under the note and around it, to find it again later.
CREATE TABLE notes (
    id         TEXT PRIMARY KEY,
    review_key TEXT NOT NULL REFERENCES reviews(key) ON DELETE CASCADE,
    track      TEXT NOT NULL DEFAULT 'all',
    commit_sha TEXT,
    path       TEXT NOT NULL,
    side       TEXT NOT NULL DEFAULT 'new',
    line       INTEGER NOT NULL,
    end_line   INTEGER NOT NULL,
    ref        TEXT NOT NULL,
    type       TEXT NOT NULL,
    text       TEXT NOT NULL,
    resolved   INTEGER NOT NULL DEFAULT 0,
    created    INTEGER NOT NULL,
    updated    INTEGER NOT NULL,
    anchor     TEXT NOT NULL
);
CREATE INDEX notes_review ON notes (review_key, resolved);
