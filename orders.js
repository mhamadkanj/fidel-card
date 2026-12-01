// The orders queue: waiters take orders, the cashier sees them all arrive and marks them paid.
//   open → taken (by a waiter or the cashier), not paid yet
//   paid → the cashier took the payment on the restaurant's till
const db = require('./db');
const { priceOrder } = require('./sales');
const { can } = require('./team');

const METHODS = { especes: 'Espèces', carte: 'Carte bancaire' };

// Orders saved before this feature are history: they count as paid
// open → collected (a waiter has the money) → paid (the money is at the cashier)
for (const column of ["status TEXT NOT NULL DEFAULT 'paid'", 'paid_at TEXT', 'paid_by INTEGER', 'updated_at TEXT', 'updated_by INTEGER',
  'collected_at TEXT', 'collected_by INTEGER', 'pay_method TEXT']) {
  try { db.exec(`ALTER TABLE orders ADD COLUMN ${column}`); } catch { /* already there */ }
}

function listOrders(scope, member) {
  let where = "o.status = 'open'";
  let order = 'o.created_at ASC';
  if (scope === 'paid') { where = "o.status = 'paid' AND o.paid_at >= datetime('now', 'start of day')"; order = 'o.paid_at DESC'; }
  if (scope === 'held') {
    where = "o.status = 'collected'";
    // a waiter only sees the money he holds himself; the cashier sees everyone's
    if (!can(member, 'reception')) where += ` AND o.collected_by = ${Number(member.id)}`;
    order = 'k.name, o.collected_at ASC';
  }
  const orders = db.prepare(`SELECT o.id, o.created_at AS at, o.total_cents AS totalCents, o.label, o.status,
      o.paid_at AS paidAt, o.updated_at AS updatedAt, u.name AS updatedByName,
      o.collected_at AS collectedAt, o.collected_by AS collectedBy, k.name AS collectedByName, o.pay_method AS method,
      c.first_name AS firstName, c.stamps, t.name AS byName, p.name AS paidByName
    FROM orders o
    LEFT JOIN customers c ON c.id = o.customer_id
    LEFT JOIN team t ON t.id = o.staff_id
    LEFT JOIN team p ON p.id = o.paid_by
    LEFT JOIN team u ON u.id = o.updated_by
    LEFT JOIN team k ON k.id = o.collected_by
    WHERE ${where}
    ORDER BY ${order}, o.id LIMIT 200`).all();
  const items = db.prepare('SELECT name, qty, price_cents AS priceCents FROM order_items WHERE order_id = ? ORDER BY id');
  return orders.map((o) => ({ ...o, items: items.all(o.id) }));
}

// Money still in the waiters' hands, per waiter (for the cashier and the owner)
function moneyHeld(member) {
  const mine = member && !can(member, 'reception') ? `AND o.collected_by = ${Number(member.id)}` : '';
  return db.prepare(`SELECT o.collected_by AS staffId, t.name, COUNT(*) AS orders,
      SUM(o.total_cents) AS cents,
      SUM(CASE WHEN o.pay_method = 'especes' THEN o.total_cents ELSE 0 END) AS cashCents,
      SUM(CASE WHEN o.pay_method = 'carte' THEN o.total_cents ELSE 0 END) AS cardCents,
      MIN(o.collected_at) AS since
    FROM orders o LEFT JOIN team t ON t.id = o.collected_by
    WHERE o.status = 'collected' ${mine}
    GROUP BY o.collected_by ORDER BY since`).all();
}

function register(app, { need }) {
  // The queue (both lists + counts, so the page and the badge stay in sync)
  app.get('/api/orders', need('commandes'), (req, res) => {
    const scope = ['paid', 'held'].includes(req.query.scope) ? req.query.scope : 'open';
    const count = (sql) => db.prepare(sql).get().n;
    const held = moneyHeld(req.member);
    res.json({
      orders: listOrders(scope, req.member),
      held,
      heldCount: held.reduce((n, h) => n + h.orders, 0),
      heldCents: held.reduce((n, h) => n + h.cents, 0),
      canReceive: can(req.member, 'reception'),
      openCount: count("SELECT COUNT(*) AS n FROM orders WHERE status = 'open'"),
      paidToday: count("SELECT COUNT(*) AS n FROM orders WHERE status = 'paid' AND paid_at >= datetime('now', 'start of day')"),
      paidTodayCents: count("SELECT COALESCE(SUM(total_cents), 0) AS n FROM orders WHERE status = 'paid' AND paid_at >= datetime('now', 'start of day')"),
    });
  });

  // Just the number, for the badge in the menu
  app.get('/api/orders/count', need('commandes'), (req, res) => {
    res.json({ openCount: db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'open'").get().n });
  });

  // Step 1: someone takes the customer's money.
  // A waiter → the money is now "chez lui". The cashier (or owner) → it is already at the till.
  app.post('/api/orders/:id/collect', need('commandes'), (req, res) => {
    const method = req.body.method;
    if (!METHODS[method]) return res.status(400).json({ error: 'Choisissez espèces ou carte bancaire.' });
    const atTill = can(req.member, 'reception');
    const r = db.prepare(`UPDATE orders SET status = ?, pay_method = ?, collected_at = datetime('now'), collected_by = ?,
        paid_at = CASE WHEN ? THEN datetime('now') END, paid_by = CASE WHEN ? THEN ? END
      WHERE id = ? AND status = 'open'`)
      .run(atTill ? 'paid' : 'collected', method, req.member.id, atTill ? 1 : 0, atTill ? 1 : 0, req.member.id, req.params.id);
    if (r.changes === 0) return res.status(409).json({ error: 'Cette commande est déjà encaissée.' });
    res.json({ ok: true, status: atTill ? 'paid' : 'collected' });
  });

  // Step 2: the cashier receives the money from the waiter
  app.post('/api/orders/:id/receive', need('reception'), (req, res) => {
    const r = db.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now'), paid_by = ? WHERE id = ? AND status = 'collected'")
      .run(req.member.id, req.params.id);
    if (r.changes === 0) return res.status(409).json({ error: 'Cette commande n\'est plus en attente.' });
    res.json({ ok: true });
  });

  // Everything one waiter holds, in one go
  app.post('/api/orders/receive-all', need('reception'), (req, res) => {
    const staffId = Number(req.body.staffId);
    const sum = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS cents FROM orders WHERE status = 'collected' AND collected_by = ?").get(staffId);
    db.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now'), paid_by = ? WHERE status = 'collected' AND collected_by = ?")
      .run(req.member.id, staffId);
    res.json({ ok: true, orders: sum.n, cents: sum.cents });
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

  // Undo a mistake: back to "not paid". Only the cashier or the owner can do it.
  app.post('/api/orders/:id/reopen', need('reception'), (req, res) => {
    db.prepare(`UPDATE orders SET status = 'open', paid_at = NULL, paid_by = NULL,
      collected_at = NULL, collected_by = NULL, pay_method = NULL WHERE id = ?`).run(req.params.id);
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

module.exports = { register, lastOrderOf, moneyHeld };
