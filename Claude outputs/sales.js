// Menu (owner), orders (till) and sales analytics (owner).
const db = require('./db');

const toCents = (value) => Math.round(Number(String(value).replace(',', '.')) * 100);

// Turns [{ id, qty }] from the till into a priced order, using prices from the database
// (never prices sent by the browser).
function priceOrder(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const lines = [];
  for (const { id, qty } of items) {
    const q = Math.floor(Number(qty));
    if (!(q >= 1 && q <= 50)) return { error: 'Quantité invalide.' };
    const dish = db.prepare('SELECT * FROM menu_items WHERE id = ? AND active = 1').get(id);
    if (!dish) return { error: 'Un plat de la commande n\'existe plus.' };
    lines.push({ menuItemId: dish.id, name: dish.name, priceCents: dish.price_cents, qty: q, vatRate: dish.vat_rate ?? 10 });
  }
  return { lines, totalCents: lines.reduce((sum, l) => sum + l.priceCents * l.qty, 0) };
}

function saveOrder(customerId, visitId, order, label = null, staffId = null) {
  const { lastInsertRowid } = db.prepare("INSERT INTO orders (customer_id, visit_id, total_cents, label, staff_id, status) VALUES (?, ?, ?, ?, ?, 'open')")
    .run(customerId, visitId, order.totalCents, label, staffId);
  const insert = db.prepare('INSERT INTO order_items (order_id, menu_item_id, name, price_cents, qty, vat_rate) VALUES (?, ?, ?, ?, ?, ?)');
  order.lines.forEach((l) => insert.run(lastInsertRowid, l.menuItemId, l.name, l.priceCents, l.qty, l.vatRate));
  return lastInsertRowid;
}

// An order is "from a returning customer" if it's on a later day than their first visit
const RETURNING = `date(o.created_at) > (SELECT date(MIN(created_at)) FROM visits WHERE customer_id = o.customer_id)`;

function register(app, { need }) {
  // ----- Menu for the till -----
  app.get('/api/menu', need(['caisse', 'reglages']), (req, res) => {
    // The 3 best sellers of the last 30 days get a "Populaire" badge
    const popular = new Set(db.prepare(`SELECT oi.menu_item_id AS id FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.created_at > datetime('now', '-30 days') AND oi.menu_item_id IS NOT NULL
      GROUP BY oi.menu_item_id ORDER BY SUM(oi.qty) DESC LIMIT 3`).all().map((r) => r.id));
    const dishes = db.prepare(`SELECT id, name, category, description, price_cents AS priceCents
      FROM menu_items WHERE active = 1 ORDER BY category, name`).all();
    res.json(dishes.map((d) => ({ ...d, popular: popular.has(d.id) })));
  });

  // ----- Public menu for customers (no PIN) -----
  app.get('/api/public/menu', (req, res) => {
    const popular = new Set(db.prepare(`SELECT oi.menu_item_id AS id FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.created_at > datetime('now', '-30 days') AND oi.menu_item_id IS NOT NULL
      GROUP BY oi.menu_item_id ORDER BY SUM(oi.qty) DESC LIMIT 3`).all().map((r) => r.id));
    const dishes = db.prepare(`SELECT id, name, category, description, price_cents AS priceCents
      FROM menu_items WHERE active = 1 ORDER BY category, name`).all();
    res.json(dishes.map((d) => ({ ...d, popular: popular.has(d.id) })));
  });

  // Only the first name and stamps: this page is opened from the customer's own card
  app.get('/api/public/card/:id', (req, res) => {
    const c = db.prepare('SELECT first_name AS firstName, stamps FROM customers WHERE id = ?').get(req.params.id);
    if (!c) return res.status(404).json({ error: 'Carte introuvable' });
    res.json({ ...c, goal: require('./wallet').GOAL });
  });

  // ----- Order without a loyalty card -----
  app.post('/api/order', need('caisse'), (req, res) => {
    const label = String(req.body.label || '').trim().slice(0, 40);
    const order = priceOrder(req.body.items);
    if (!order) return res.status(400).json({ error: 'Choisissez au moins un plat.' });
    if (order.error) return res.status(400).json({ error: order.error });
    if (!label) return res.status(400).json({ error: 'Indiquez pour qui est la commande : un prénom ou un numéro de table.' });
    const orderId = saveOrder(null, null, order, label, req.member.id);
    res.json({ orderId, totalCents: order.totalCents, label });
  });

  // ----- Menu management (owner) -----
  app.get('/api/owner/menu', need('reglages'), (req, res) => {
    res.json(db.prepare('SELECT id, name, category, description, price_cents AS priceCents, vat_rate AS vatRate, active FROM menu_items WHERE active >= 0 ORDER BY category, name').all());
  });

  function readDish(body) {
    const name = String(body.name || '').trim().slice(0, 60);
    const category = String(body.category || '').trim().slice(0, 30) || 'Plats';
    const description = String(body.description || '').trim().slice(0, 160);
    const priceCents = toCents(body.price);
    if (!name) return { error: 'Donnez un nom au plat.' };
    if (!(priceCents > 0 && priceCents < 100000)) return { error: 'Indiquez un prix entre 0,01 et 999 €.' };
    // VAT: 10 % (on site) unless the owner picks 5.5 % or 20 % (alcohol)
    const vatRate = body.vatRate === undefined ? undefined : Number(body.vatRate);
    if (vatRate !== undefined && ![10, 5.5, 20].includes(vatRate)) return { error: 'Taux de TVA invalide.' };
    return { name, category, priceCents, description, vatRate };
  }

  app.post('/api/owner/menu', need('reglages'), (req, res) => {
    const d = readDish(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    db.prepare('INSERT INTO menu_items (name, category, price_cents, description, vat_rate) VALUES (?, ?, ?, ?, ?)')
      .run(d.name, d.category, d.priceCents, d.description, d.vatRate ?? 10);
    res.json({ ok: true });
  });

  app.put('/api/owner/menu/:id', need('reglages'), (req, res) => {
    const d = readDish(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    const active = req.body.active === false ? 0 : 1;
    db.prepare('UPDATE menu_items SET name = ?, category = ?, price_cents = ?, description = ?, active = ?, vat_rate = COALESCE(?, vat_rate) WHERE id = ?')
      .run(d.name, d.category, d.priceCents, d.description, active, d.vatRate ?? null, req.params.id);
    res.json({ ok: true });
  });

  // Removing a dish hides it (active = -1) so past orders keep their history
  app.delete('/api/owner/menu/:id', need('reglages'), (req, res) => {
    db.prepare('UPDATE menu_items SET active = -1 WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  // ----- Sales analytics (owner) -----
  app.get('/api/owner/sales', need('pilotage'), (req, res) => {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const since = `-${days} days`;
    const one = (sql, ...args) => db.prepare(sql).get(...args);

    const totals = one(`SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS revenue,
        COUNT(DISTINCT customer_id) AS customers
      FROM orders WHERE created_at > datetime('now', ?)`, since);
    const returning = one(`SELECT COALESCE(SUM(o.total_cents), 0) AS revenue, COUNT(*) AS orders
      FROM orders o WHERE o.created_at > datetime('now', ?) AND o.customer_id IS NOT NULL AND ${RETURNING}`, since);
    // Orders from customers with a loyalty card (the rest were recorded without a card)
    const members = one(`SELECT COALESCE(SUM(total_cents), 0) AS revenue, COUNT(*) AS orders
      FROM orders WHERE created_at > datetime('now', ?) AND customer_id IS NOT NULL`, since);

    // Revenue per day (7 and 30 days) or per week (90 days)
    const byDayRows = db.prepare(`SELECT date(created_at) AS day, SUM(total_cents) AS revenue, COUNT(*) AS orders
      FROM orders WHERE created_at > date('now', ?) GROUP BY day`).all(`-${days - 1} days`);
    const byDay = Object.fromEntries(byDayRows.map((r) => [r.day, r]));
    let series = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      series.push({ day, revenue: byDay[day]?.revenue || 0, orders: byDay[day]?.orders || 0 });
    }
    let grouping = 'day';
    if (days === 90) {
      grouping = 'week';
      const weeks = [];
      for (let i = 0; i < series.length; i += 7) {
        const chunk = series.slice(i, i + 7);
        weeks.push({ day: chunk[0].day, revenue: chunk.reduce((s, d) => s + d.revenue, 0), orders: chunk.reduce((s, d) => s + d.orders, 0) });
      }
      series = weeks;
    }

    // Busiest hours (local time of the server)
    const byHour = db.prepare(`SELECT CAST(strftime('%H', created_at, 'localtime') AS INTEGER) AS hour,
        SUM(total_cents) AS revenue, COUNT(*) AS orders
      FROM orders WHERE created_at > datetime('now', ?) GROUP BY hour ORDER BY hour`).all(since);

    const topDishes = db.prepare(`SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.qty * oi.price_cents) AS revenue
      FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.created_at > datetime('now', ?) GROUP BY oi.name ORDER BY revenue DESC LIMIT 8`).all(since);

    const topCustomers = db.prepare(`SELECT c.first_name AS firstName, COUNT(*) AS orders, SUM(o.total_cents) AS spent
      FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE o.created_at > datetime('now', ?) GROUP BY o.customer_id ORDER BY spent DESC LIMIT 8`).all(since);

    const categories = db.prepare(`SELECT COALESCE(m.category, 'Autres') AS category, SUM(oi.qty * oi.price_cents) AS revenue
      FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN menu_items m ON m.id = oi.menu_item_id
      WHERE o.created_at > datetime('now', ?) GROUP BY category ORDER BY revenue DESC`).all(since);

    // Latest orders: who (card holder's first name, or the name/table typed at the till), what, how much
    const recentOrders = db.prepare(`SELECT o.id, o.created_at AS at, o.total_cents AS totalCents,
        c.first_name AS firstName, o.label, t.name AS byName,
        (SELECT GROUP_CONCAT(qty || ' × ' || name, ', ') FROM order_items WHERE order_id = o.id) AS dishes
      FROM orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN team t ON t.id = o.staff_id
      WHERE o.created_at > datetime('now', ?) ORDER BY o.created_at DESC, o.id DESC LIMIT 15`).all(since);

    res.json({ days, grouping, totals, returning, members, recentOrders, series, byHour, topDishes, topCustomers, categories });
  });
}

// Real money from returning customers over the last 30 days / since the start (used on Aperçu)
function returningRevenue(days) {
  const where = days ? `AND o.created_at > datetime('now', '-${days} days')` : '';
  return db.prepare(`SELECT COALESCE(SUM(o.total_cents), 0) AS cents, COUNT(*) AS orders
    FROM orders o WHERE o.customer_id IS NOT NULL AND ${RETURNING} ${where}`).get();
}

// Money spent by loyalty card holders (all their orders), over N days or since the start
function memberRevenue(days) {
  const where = days ? `AND created_at > datetime('now', '-${days} days')` : '';
  return db.prepare(`SELECT COALESCE(SUM(total_cents), 0) AS cents, COUNT(*) AS orders
    FROM orders WHERE customer_id IS NOT NULL ${where}`).get();
}

// Average bill, calculated from the orders of the last 90 days (with or without a card)
function autoAverageTicket() {
  const r = db.prepare(`SELECT AVG(total_cents) AS avg, COUNT(*) AS n FROM orders
    WHERE created_at > datetime('now', '-90 days')`).get();
  return r.n ? Math.round(r.avg) : null;
}

module.exports = { register, priceOrder, saveOrder, returningRevenue, memberRevenue, autoAverageTicket };
