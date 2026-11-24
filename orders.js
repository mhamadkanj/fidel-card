// The orders queue: waiters take orders, the cashier sees them all arrive and marks them paid.
//   open → taken (by a waiter or the cashier), not paid yet
//   paid → the cashier took the payment on the restaurant's till
const db = require('./db');
const { priceOrder } = require('./sales');

// Orders saved before this feature are history: they count as paid
for (const column of ["status TEXT NOT NULL DEFAULT 'paid'", 'paid_at TEXT', 'paid_by INTEGER', 'updated_at TEXT', 'updated_by INTEGER']) {
  try { db.exec(`ALTER TABLE orders ADD COLUMN ${column}`); } catch { /* already there */ }
}

function listOrders(scope) {
  const where = scope === 'paid'
    ? "o.status = 'paid' AND o.paid_at >= datetime('now', 'start of day')"
    : "o.status = 'open'";
  const orders = db.prepare(`SELECT o.id, o.created_at AS at, o.total_cents AS totalCents, o.label, o.status,
      o.paid_at AS paidAt, o.updated_at AS updatedAt, u.name AS updatedByName,
      c.first_name AS firstName, c.stamps, t.name AS byName, p.name AS paidByName
    FROM orders o
    LEFT JOIN customers c ON c.id = o.customer_id
    LEFT JOIN team t ON t.id = o.staff_id
    LEFT JOIN team p ON p.id = o.paid_by
    LEFT JOIN team u ON u.id = o.updated_by
    WHERE ${where}
    ORDER BY ${scope === 'paid' ? 'o.paid_at DESC' : 'o.created_at ASC'}, o.id LIMIT 100`).all();
  const items = db.prepare('SELECT name, qty, price_cents AS priceCents FROM order_items WHERE order_id = ? ORDER BY id');
  return orders.map((o) => ({ ...o, items: items.all(o.id) }));
}

function register(app, { need }) {
  // The queue (both lists + counts, so the page and the badge stay in sync)
  app.get('/api/orders', need('commandes'), (req, res) => {
    const scope = req.query.scope === 'paid' ? 'paid' : 'open';
    const count = (sql) => db.prepare(sql).get().n;
    res.json({
      orders: listOrders(scope),
      openCount: count("SELECT COUNT(*) AS n FROM orders WHERE status = 'open'"),
      paidToday: count("SELECT COUNT(*) AS n FROM orders WHERE status = 'paid' AND paid_at >= datetime('now', 'start of day')"),
      paidTodayCents: count("SELECT COALESCE(SUM(total_cents), 0) AS n FROM orders WHERE status = 'paid' AND paid_at >= datetime('now', 'start of day')"),
    });
  });

  // Just the number, for the badge in the menu
  app.get('/api/orders/count', need('commandes'), (req, res) => {
    res.json({ openCount: db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'open'").get().n });
  });

  app.post('/api/orders/:id/paid', need('commandes'), (req, res) => {
    const r = db.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now'), paid_by = ? WHERE id = ? AND status = 'open'")
      .run(req.member.id, req.params.id);
    if (r.changes === 0) return res.status(409).json({ error: 'Cette commande est déjà encaissée.' });
    res.json({ ok: true });
  });

  // Add dishes to an order that is not paid yet (a dessert, another drink…).
  // Same dish already in the order → its quantity goes up, so the ticket stays short.
  app.post('/api/orders/:id/items', need('caisse'), (req, res) => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
    if (!order) return res.status(404).json({ error: 'Commande introuvable' });
    if (order.status !== 'open') return res.status(409).json({ error: 'Cette commande est déjà encaissée : faites une nouvelle commande.' });
    const added = priceOrder(req.body.items);
    if (!added) return res.status(400).json({ error: 'Choisissez au moins un plat.' });
    if (added.error) return res.status(400).json({ error: added.error });

    const existing = db.prepare('SELECT id FROM order_items WHERE order_id = ? AND menu_item_id = ? AND price_cents = ?');
    const bump = db.prepare('UPDATE order_items SET qty = qty + ? WHERE id = ?');
    const insert = db.prepare('INSERT INTO order_items (order_id, menu_item_id, name, price_cents, qty, vat_rate) VALUES (?, ?, ?, ?, ?, ?)');
    for (const l of added.lines) {
      const line = existing.get(order.id, l.menuItemId, l.priceCents);
      if (line) bump.run(l.qty, line.id);
      else insert.run(order.id, l.menuItemId, l.name, l.priceCents, l.qty, l.vatRate);
    }
    const total = order.total_cents + added.totalCents;
    db.prepare("UPDATE orders SET total_cents = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?")
      .run(total, req.member.id, order.id);
    res.json({ ok: true, addedCents: added.totalCents, totalCents: total });
  });

  // Undo a mistake
  app.post('/api/orders/:id/reopen', need('commandes'), (req, res) => {
    db.prepare("UPDATE orders SET status = 'open', paid_at = NULL, paid_by = NULL WHERE id = ?").run(req.params.id);
    res.json({ ok: true });
  });
}

// "Comme d'habitude": the dishes of the customer's last order that are still on the menu
function lastOrderOf(customerId) {
  const last = db.prepare('SELECT id FROM orders WHERE customer_id = ? ORDER BY created_at DESC, id DESC LIMIT 1').get(customerId);
  if (!last) return [];
  return db.prepare(`SELECT m.id, m.name, oi.qty FROM order_items oi
    JOIN menu_items m ON m.id = oi.menu_item_id AND m.active = 1
    WHERE oi.order_id = ? ORDER BY oi.id`).all(last.id);
}

module.exports = { register, lastOrderOf };
