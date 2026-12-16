-- Book: notebooks, their pages, and the Excalidraw shapes placed on the pages.

CREATE TABLE books (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    color    TEXT NOT NULL,              -- cover colour
    created  REAL NOT NULL,              -- unix time
    updated  REAL NOT NULL,              -- last change to the book or one of its pages
    position INTEGER NOT NULL            -- order on the shelf
);

CREATE TABLE pages (
    id       TEXT PRIMARY KEY,
    book_id  TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,           -- page order in the book (1, 2, ...)
    text     TEXT NOT NULL DEFAULT '',   -- the written lines, one per ruled line ("\n" between them)
    strokes  TEXT NOT NULL DEFAULT '[]', -- hand drawing: JSON [{color, width, points: [[x, y], ...]}] in page units
    created  REAL NOT NULL,
    written  REAL,                       -- when something was first written or drawn on the page
    updated  REAL                        -- last time its content changed
);
CREATE INDEX pages_book ON pages(book_id, position);

CREATE TABLE shapes (
    id       TEXT NOT NULL,              -- unique within its page
    page_id  TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    x        REAL NOT NULL,              -- position and size on the page, in page units (600 x 840)
    y        REAL NOT NULL,
    w        REAL NOT NULL,
    h        REAL NOT NULL,
    elements TEXT NOT NULL,              -- the Excalidraw elements (JSON), to edit or re-render later
    svg      TEXT NOT NULL,              -- the shapes drawn as SVG, shown on the page
    position INTEGER NOT NULL,           -- stacking order
    PRIMARY KEY (page_id, id)
);
