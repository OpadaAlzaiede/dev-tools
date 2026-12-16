-- Which side a book opens from: ltr (from the left, page 1 on the left, like English)
-- or rtl (from the right, page 1 on the right, like Arabic).
ALTER TABLE books ADD COLUMN direction TEXT NOT NULL DEFAULT 'ltr' CHECK (direction IN ('ltr', 'rtl'));
