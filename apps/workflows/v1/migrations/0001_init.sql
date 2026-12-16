-- Workflows database (apps/workflows/data/app.db). The workflow .md files stay as files next to it.

CREATE TABLE folders (
    id       TEXT PRIMARY KEY,           -- 12 hex characters
    name     TEXT NOT NULL,
    created  REAL NOT NULL,              -- unix time
    position INTEGER NOT NULL            -- order in the sidebar
);

-- Which folder a workflow is in (a workflow without a row is outside any folder). Keyed by the
-- workflow id (its file name), not a foreign key: the files are not in the database.
CREATE TABLE workflow_folders (
    workflow  TEXT PRIMARY KEY,
    folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE  -- deleting a folder frees its workflows
);

CREATE INDEX idx_workflow_folders_folder ON workflow_folders(folder_id);
