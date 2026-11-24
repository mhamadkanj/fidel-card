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

// Menu, and what each loyalty customer ordered (prices in cents to avoid rounding errors)
db.exec(`
  CREATE TABLE IF NOT EXISTS menu_items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    category    TEXT NOT NULL DEFAULT 'Plats',
    price_cents INTEGER NOT NULL,
    active      INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS orders (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id TEXT REFERENCES customers(id),
    visit_id    INTEGER REFERENCES visits(id),
    total_cents INTEGER NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id     INTEGER NOT NULL REFERENCES orders(id),
    menu_item_id INTEGER REFERENCES menu_items(id),
    name         TEXT NOT NULL,
    price_cents  INTEGER NOT NULL,
    qty          INTEGER NOT NULL
  );
`);

// Added later: a short description for each dish
try { db.exec('ALTER TABLE menu_items ADD COLUMN description TEXT'); } catch { /* already there */ }

// Upgrade: orders can now be recorded without a loyalty card (customer_id empty).
// Older databases had customer_id required, so the table is rebuilt once, keeping every order.
const customerColumn = db.prepare('PRAGMA table_info(orders)').all().find((c) => c.name === 'customer_id');
if (customerColumn && customerColumn.notnull) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    PRAGMA legacy_alter_table = ON;
    BEGIN;
    CREATE TABLE orders_new (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id TEXT REFERENCES customers(id),
      visit_id    INTEGER REFERENCES visits(id),
      total_cents INTEGER NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO orders_new (id, customer_id, visit_id, total_cents, created_at)
      SELECT id, customer_id, visit_id, total_cents, created_at FROM orders;
    DROP TABLE orders;
    ALTER TABLE orders_new RENAME TO orders;
    COMMIT;
    PRAGMA legacy_alter_table = OFF;
    PRAGMA foreign_keys = ON;
  `);
  console.log('🔧 Database upgraded: orders without a card are now possible');
}

// Added later: who an order without a card was for (a name or a table number)
try { db.exec('ALTER TABLE orders ADD COLUMN label TEXT'); } catch { /* already there */ }

module.exports = db;
