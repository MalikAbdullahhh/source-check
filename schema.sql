-- Every check, for the public counter and for spotting abuse. No IPs stored.
CREATE TABLE IF NOT EXISTS checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  sid TEXT NOT NULL,          -- truncated hash of session + IP
  host TEXT NOT NULL,         -- hostname of the cited page
  verdict TEXT NOT NULL,      -- supported | partly | not_supported | unreachable
  hops INTEGER NOT NULL,      -- 0 = cited page only, 1 = followed the page's own citation
  ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS daily (day TEXT PRIMARY KEY, n INTEGER NOT NULL);
