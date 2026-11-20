const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync('data.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS customers (
    id          TEXT PRIMARY KEY,
    first_name  TEXT NOT NULL,
    stamps      INTEGER NOT NULL DEFAULT 1,
    rewards     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS visits (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id  TEXT NOT NULL REFERENCES customers(id),
    type         TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    header      TEXT NOT NULL,
    body        TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Added later: who the message was for (empty = everyone), how many cards got it,
// when it expires (empty = never) and whether it was deleted
for (const column of ['customer_id TEXT', 'sent INTEGER NOT NULL DEFAULT 0', 'ends_at TEXT', "status TEXT NOT NULL DEFAULT 'active'"]) {
  try { db.exec(`ALTER TABLE messages ADD COLUMN ${column}`); } catch { /* already there */ }
}

// Settings (key → value), e.g. the automatic reminder
db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);

// When we last sent a "we miss you" reminder to this customer
try { db.exec('ALTER TABLE customers ADD COLUMN last_nudge_at TEXT'); } catch { /* already there */ }

// Each "we miss you" reminder that reached a card (so it can be deleted later)
db.exec(`
  CREATE TABLE IF NOT EXISTS reminders (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id TEXT NOT NULL REFERENCES customers(id),
    message_id  TEXT NOT NULL,
    header      TEXT NOT NULL,
    body        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'active',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

module.exports = db;
