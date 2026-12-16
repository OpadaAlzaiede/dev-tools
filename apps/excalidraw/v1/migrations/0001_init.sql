-- Folders of the gallery.
CREATE TABLE folders (
    id      TEXT PRIMARY KEY,
    name    TEXT NOT NULL,
    created REAL NOT NULL
);

-- Drawing metadata (the scene and preview are files in data/drawings/, or data/trash/ once deleted).
CREATE TABLE drawings (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    created  REAL NOT NULL,
    updated  REAL NOT NULL,
    elements INTEGER,                                       -- shapes drawn (not deleted)
    folder   TEXT REFERENCES folders(id) ON DELETE SET NULL, -- NULL: no folder
    mermaid  TEXT,                                          -- diagram source the page converts on first open
    deleted  REAL                                           -- NULL: in the gallery; else when it went to the trash
);
CREATE INDEX drawings_folder ON drawings(folder);
CREATE INDEX drawings_deleted ON drawings(deleted);

-- The shape library, in order (items are Excalidraw library items, kept as JSON).
CREATE TABLE library_items (
    position INTEGER PRIMARY KEY,
    id       TEXT,
    item     TEXT NOT NULL
);
