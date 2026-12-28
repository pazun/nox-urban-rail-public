CREATE TABLE networks (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'published' CHECK (state IN ('published', 'unpublished', 'archived')),
  published_revision INTEGER REFERENCES revisions(id),
  -- 'dataset' networks follow data/ on refresh; 'editor' networks have been published by a person and never get overwritten.
  owner TEXT NOT NULL DEFAULT 'dataset' CHECK (owner IN ('dataset', 'editor')),
  dataset_hash TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  network_id TEXT NOT NULL REFERENCES networks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('dataset', 'editor')),
  message TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  counts TEXT NOT NULL,
  bundle BLOB NOT NULL            -- gzip JSON
);
CREATE INDEX revisions_by_network ON revisions(network_id, id DESC);
CREATE TABLE drafts (
  network_id TEXT PRIMARY KEY REFERENCES networks(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,       -- optimistic lock
  base_revision INTEGER,
  author TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  bundle BLOB NOT NULL
);
CREATE TABLE catalog (network_id TEXT PRIMARY KEY REFERENCES networks(id) ON DELETE CASCADE, entry TEXT NOT NULL);
CREATE TABLE station_index (network_id TEXT NOT NULL REFERENCES networks(id) ON DELETE CASCADE, station_id TEXT NOT NULL, names TEXT NOT NULL, keys TEXT NOT NULL, colors TEXT NOT NULL, PRIMARY KEY (network_id, station_id)) WITHOUT ROWID;
CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE audit (id INTEGER PRIMARY KEY, at TEXT NOT NULL, username TEXT NOT NULL, action TEXT NOT NULL, network_id TEXT, detail TEXT);
