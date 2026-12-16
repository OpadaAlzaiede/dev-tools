-- Your own order of the apps on the home page (NULL: not ordered yet, after the ordered ones by manifest order).
ALTER TABLE apps ADD COLUMN position INTEGER;
