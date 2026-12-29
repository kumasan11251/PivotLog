CREATE TABLE IF NOT EXISTS daily_counts (
  day TEXT NOT NULL,
  page TEXT NOT NULL,
  source TEXT NOT NULL,
  action TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (day, page, source, action)
) WITHOUT ROWID;
