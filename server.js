const express = require('express');
const crypto = require('crypto');
const { createSaveLink, setCardStamps, sendMessageToCard, changeMessageOnCard, GOAL } = require('./wallet');
const db = require('./db');
const winback = require('./winback');
const sales = require('./sales');
const receipts = require('./receipts');
const orders = require('./orders');

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.static('public'));
// QR code library, served by us (no dependency on an outside website)
app.get('/vendor/qrcode.js', (req, res) => res.sendFile(require.resolve('qrcode-generator')));

// ---------- Team & access ----------
// Each person has their own PIN and only reaches the parts the owner gave them (see team.js)
const team = require('./team');
const { need } = team;
team.register(app);

async function syncCard(customerId, stamps) {
  try {
    await setCardStamps(customerId, stamps);
  } catch (err) {
    console.warn('⚠️ Google card not updated:', customerId, err.response?.status || err.message);
  }
}

// ---------- Pages ----------
app.get('/join', (req, res) => res.sendFile(__dirname + '/public/join.html'));
app.get('/app', (req, res) => res.sendFile(__dirname + '/public/app.html'));
// The customer's menu, opened from the "Voir le menu" button on their Wallet card
app.get(['/m', '/m/:id'], (req, res) => res.sendFile(__dirname + '/public/menu.html'));
app.get('/staff', (req, res) => res.redirect('/app#caisse'));
app.get('/dashboard', (req, res) => res.redirect('/app#apercu'));

// ---------- Customer sign-up ----------
app.post('/join', (req, res) => {
  const firstName = (req.body.firstName || '').trim().slice(0, 40);
  if (!firstName || !req.body.consent) {
    return res.status(400).send('Prénom et accord requis.');
  }

  const customerId = 'c_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  console.log('🆕 New customer:', customerId, firstName);
  db.prepare('INSERT INTO customers (id, first_name) VALUES (?, ?)').run(customerId, firstName);
  db.prepare("INSERT INTO visits (customer_id, type) VALUES (?, 'stamp')").run(customerId);

  res.redirect(createSaveLink(customerId, firstName));
});

// ---------- Test only (local) ----------
app.get('/customers', (req, res) => {
  res.json(db.prepare('SELECT * FROM customers ORDER BY created_at DESC').all());
});

// ---------- Staff API ----------
app.get('/api/customer/:id', need('caisse'), (req, res) => {
  const c = db.prepare('SELECT first_name, stamps, rewards FROM customers WHERE id = ?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Client introuvable' });
  res.json({ firstName: c.first_name, stamps: c.stamps, rewards: c.rewards, goal: GOAL, lastOrder: orders.lastOrderOf(req.params.id) });
});

// A visit at the till: saves the order (if dishes were chosen) and adds a stamp when allowed
app.post('/api/stamp', need('caisse'), async (req, res) => {
  const id = String(req.body.customerId || '').trim();
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!customer) return res.status(404).json({ error: 'Client introuvable' });

  const order = sales.priceOrder(req.body.items);
  if (order?.error) return res.status(400).json({ error: order.error });

  // Can we add a stamp?
  const cooldown = Number(process.env.STAMP_COOLDOWN_MINUTES ?? 120);
  const recent = db.prepare(
    "SELECT 1 FROM visits WHERE customer_id = ? AND type = 'stamp' AND created_at > datetime('now', ?)"
  ).get(id, `-${cooldown} minutes`);
  let noStampReason = null;
  if (customer.stamps >= GOAL) noStampReason = 'Carte pleine : offrez le plat.';
  else if (recent) noStampReason = `Déjà tamponné il y a moins de ${cooldown} min.`;

  // Nothing to do at all → error, as before
  if (noStampReason && !order) return res.status(noStampReason.startsWith('Carte') ? 400 : 429).json({ error: noStampReason });

  let stamps = customer.stamps;
  let visitId = null;
  if (!noStampReason) {
    stamps += 1;
    db.prepare('UPDATE customers SET stamps = ? WHERE id = ?').run(stamps, id);
    visitId = db.prepare("INSERT INTO visits (customer_id, type, staff_id) VALUES (?, 'stamp', ?)").run(id, req.member.id).lastInsertRowid;
  }
  const orderId = order ? sales.saveOrder(id, visitId, order, null, req.member.id) : null;
  if (!noStampReason) await syncCard(id, stamps);

  // Option in "Ticket": put the ticket on the card by itself after each order
  let receiptSent = false;
  if (orderId && receipts.getSettings().autoSend) receiptSent = (await receipts.sendToCard(orderId)).ok;

  res.json({
    firstName: customer.first_name, stamps, goal: GOAL,
    stamped: !noStampReason, noStampReason,
    totalCents: order ? order.totalCents : null,
    orderId, receiptSent,
  });
});

app.post('/api/redeem', need('caisse'), async (req, res) => {
  const id = String(req.body.customerId || '').trim();
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!customer) return res.status(404).json({ error: 'Client introuvable' });
  if (customer.stamps < GOAL) {
    return res.status(400).json({ error: `Pas encore : ${customer.stamps} / ${GOAL}` });
  }

  db.prepare('UPDATE customers SET stamps = 0, rewards = rewards + 1 WHERE id = ?').run(id);
  db.prepare("INSERT INTO visits (customer_id, type, staff_id) VALUES (?, 'reward', ?)").run(id, req.member.id);
  await syncCard(id, 0);

  res.json({ firstName: customer.first_name, stamps: 0, goal: GOAL, rewarded: true });
});

// ---------- Owner dashboard API ----------
app.get('/api/owner/stats', need(['pilotage', 'marketing']), (req, res) => {
  const one = (sql) => db.prepare(sql).get().n;

  const totals = {
    customers: one('SELECT COUNT(*) AS n FROM customers'),
    visitsWeek: one("SELECT COUNT(*) AS n FROM visits WHERE type = 'stamp' AND created_at > datetime('now', '-7 days')"),
    rewards: one("SELECT COUNT(*) AS n FROM visits WHERE type = 'reward'"),
    returning: one(`SELECT COUNT(*) AS n FROM (
      SELECT customer_id FROM visits WHERE type = 'stamp' GROUP BY customer_id HAVING COUNT(*) > 1)`),
  };

  // visits and revenue per day for the last 14 days (days with nothing = 0)
  const rows = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS n FROM visits
    WHERE type = 'stamp' AND created_at >= date('now', '-13 days') GROUP BY day`).all();
  const byDay = Object.fromEntries(rows.map((r) => [r.day, r.n]));
  const revRows = db.prepare(`SELECT date(created_at) AS day, SUM(total_cents) AS cents FROM orders
    WHERE created_at >= date('now', '-13 days') GROUP BY day`).all();
  const revByDay = Object.fromEntries(revRows.map((r) => [r.day, r.cents]));
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    daily.push({ day, visits: byDay[day] || 0, revenueCents: revByDay[day] || 0 });
  }

  // This week vs the week before, for the trend arrows
  const week = (sql) => ({
    now: db.prepare(sql).get('-7 days', '+0 days').n,
    before: db.prepare(sql).get('-14 days', '-7 days').n,
  });
  const kpi = {
    visits: week(`SELECT COUNT(*) AS n FROM visits WHERE type = 'stamp'
      AND created_at > datetime('now', ?) AND created_at <= datetime('now', ?)`),
    newCustomers: week(`SELECT COUNT(*) AS n FROM customers
      WHERE created_at > datetime('now', ?) AND created_at <= datetime('now', ?)`),
    memberCents: week(`SELECT COALESCE(SUM(total_cents), 0) AS n FROM orders WHERE customer_id IS NOT NULL
      AND created_at > datetime('now', ?) AND created_at <= datetime('now', ?)`),
    returnRate: (() => {
      const r = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN n > 1 THEN 1 ELSE 0 END) AS back FROM (
        SELECT customer_id, COUNT(*) AS n FROM visits WHERE type = 'stamp' GROUP BY customer_id)`).get();
      return r.total ? Math.round((r.back / r.total) * 100) : null;
    })(),
  };

  // What needs the owner's attention
  const todo = {
    moneyHeld: orders.moneyHeld(null),
    toRemind: winback.dueCustomers(winback.getSettings().days).length,
    remindersOn: winback.getSettings().enabled,
    fullCards: one(`SELECT COUNT(*) AS n FROM customers WHERE stamps >= ${GOAL}`),
    offersThisWeek: one("SELECT COUNT(*) AS n FROM messages WHERE status = 'active' AND created_at > datetime('now', '-7 days')"),
    dishes: one('SELECT COUNT(*) AS n FROM menu_items WHERE active = 1'),
  };

  const recent = db.prepare(`SELECT c.first_name AS firstName, v.type, v.created_at AS at, t.name AS byName
    FROM visits v JOIN customers c ON c.id = v.customer_id LEFT JOIN team t ON t.id = v.staff_id ORDER BY v.created_at DESC, v.id DESC LIMIT 8`).all();

  const customers = db.prepare(`SELECT c.id, c.first_name AS firstName, c.stamps, c.rewards, c.created_at AS joined,
      COALESCE((SELECT SUM(total_cents) FROM orders WHERE customer_id = c.id), 0) AS spentCents
    FROM customers c ORDER BY c.created_at DESC LIMIT 50`).all();

  const messages = db.prepare(`SELECT m.id, m.header, m.body, m.sent, m.ends_at AS endsAt, m.customer_id AS toId,
      m.created_at AS at, c.first_name AS toName, t.name AS byName
    FROM messages m LEFT JOIN customers c ON c.id = m.customer_id LEFT JOIN team t ON t.id = m.staff_id
    WHERE m.status = 'active' ORDER BY m.id DESC LIMIT 10`).all();

  // Return visits = every stamp except each customer's first visit
  const returnVisits = (sinceDays) => db.prepare(`
    SELECT COUNT(*) AS n FROM visits v
    WHERE v.type = 'stamp'
      AND v.id <> (SELECT MIN(id) FROM visits WHERE customer_id = v.customer_id AND type = 'stamp')
      ${sinceDays ? "AND v.created_at > datetime('now', ?)" : ''}`)
    .get(...(sinceDays ? [`-${sinceDays} days`] : [])).n;

  // Everything below is calculated automatically from the orders entered at the till
  const member30 = sales.memberRevenue(30);
  const memberAll = sales.memberRevenue(0);
  const returning30 = sales.returningRevenue(30);
  const value = {
    memberCents30: member30.cents,        // spent by card holders, last 30 days
    memberOrders30: member30.orders,
    memberCentsAll: memberAll.cents,      // since the start
    returningCents30: returning30.cents,  // part from customers who came back
    avgTicketCents: sales.autoAverageTicket(), // for an estimate when card orders are missing
    returnVisits30: returnVisits(30),
  };

  res.json({ goal: GOAL, totals, kpi, todo, daily, recent, customers, messages, value });
});

// Runs a task on many cards, 10 at a time. Returns how many worked.
async function forEachCard(customerIds, task) {
  let done = 0;
  let failed = 0;
  for (let i = 0; i < customerIds.length; i += 10) {
    const batch = customerIds.slice(i, i + 10);
    const results = await Promise.allSettled(batch.map(task));
    results.forEach((r, j) => {
      if (r.status === 'fulfilled' && r.value !== false) return done++;
      if (r.status === 'rejected') {
        failed++;
        const err = r.reason;
        console.warn('⚠️ Card not updated:', batch[j], err.response?.status || '', err.response?.data?.error?.message || err.message);
      }
    });
  }
  return { done, failed };
}

function readOffer(req) {
  const header = String(req.body.header || '').trim().slice(0, 60);
  const body = String(req.body.body || '').trim().slice(0, 300);
  const endsAt = req.body.endsAt ? new Date(req.body.endsAt) : null;
  if (!header || !body) return { error: 'Ajoutez un titre et un message.' };
  if (endsAt && (isNaN(endsAt) || endsAt < new Date())) return { error: 'La date de fin doit être dans le futur.' };
  return { header, body, endsAt: endsAt ? endsAt.toISOString() : null };
}

function targetsOf(customerId) {
  return customerId
    ? [customerId]
    : db.prepare('SELECT id FROM customers').all().map((c) => c.id);
}

// Send a new offer (to everyone, or to one customer)
app.post('/api/owner/message', need('marketing'), async (req, res) => {
  const offer = readOffer(req);
  if (offer.error) return res.status(400).json({ error: offer.error });

  const customerId = String(req.body.customerId || '').trim() || null;
  if (customerId && !db.prepare('SELECT 1 FROM customers WHERE id = ?').get(customerId)) {
    return res.status(404).json({ error: 'Client introuvable' });
  }

  // Save first: the database id gives the offer the same id on every card
  const { lastInsertRowid } = db.prepare('INSERT INTO messages (header, body, customer_id, ends_at, staff_id) VALUES (?, ?, ?, ?, ?)')
    .run(offer.header, offer.body, customerId, offer.endsAt, req.member.id);
  const messageId = `offer_${lastInsertRowid}`;

  const targets = targetsOf(customerId);
  const { done, failed } = await forEachCard(targets, (id) => sendMessageToCard(id, { ...offer, id: messageId }));

  db.prepare('UPDATE messages SET sent = ? WHERE id = ?').run(done, lastInsertRowid);
  res.json({ sent: done, skipped: failed, total: targets.length });
});

// Edit an offer already sent (no new notification)
app.put('/api/owner/message/:id', need('marketing'), async (req, res) => {
  const saved = db.prepare("SELECT * FROM messages WHERE id = ? AND status = 'active'").get(req.params.id);
  if (!saved) return res.status(404).json({ error: 'Offre introuvable' });

  const offer = readOffer(req);
  if (offer.error) return res.status(400).json({ error: offer.error });

  const messageId = `offer_${saved.id}`;
  const { done } = await forEachCard(targetsOf(saved.customer_id), (id) => changeMessageOnCard(id, messageId, offer));

  db.prepare('UPDATE messages SET header = ?, body = ?, ends_at = ? WHERE id = ?')
    .run(offer.header, offer.body, offer.endsAt, saved.id);
  res.json({ updated: done });
});

// Delete an offer from every card
app.delete('/api/owner/message/:id', need('marketing'), async (req, res) => {
  const saved = db.prepare("SELECT * FROM messages WHERE id = ? AND status = 'active'").get(req.params.id);
  if (!saved) return res.status(404).json({ error: 'Offre introuvable' });

  const messageId = `offer_${saved.id}`;
  const { done } = await forEachCard(targetsOf(saved.customer_id), (id) => changeMessageOnCard(id, messageId, null));

  db.prepare("UPDATE messages SET status = 'deleted' WHERE id = ?").run(saved.id);
  res.json({ removed: done });
});

// ---------- Addresses for the printed QR codes ----------
app.get('/api/owner/links', need('reglages'), (req, res) => {
  const base = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  res.json({
    base,
    menuUrl: `${base}/m`,
    joinUrl: `${base}/join`,
    // localhost only works on this computer: warn before printing
    local: /localhost|127\.0\.0\.1/.test(base),
  });
});

// ---------- Average bill (for "what the card brought you") ----------
function getBusiness() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'business'").get();
  return { avgTicket: null, ...(row ? JSON.parse(row.value) : {}) };
}

app.put('/api/owner/business', need('reglages'), (req, res) => {
  const avgTicket = Number(String(req.body.avgTicket || '').replace(',', '.'));
  if (!(avgTicket > 0 && avgTicket < 1000)) return res.status(400).json({ error: 'Indiquez un montant entre 1 et 999 €.' });
  const next = { ...getBusiness(), avgTicket: Math.round(avgTicket * 100) / 100 };
  db.prepare("INSERT INTO settings (key, value) VALUES ('business', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify(next));
  res.json(next);
});

// ---------- Automatic "we miss you" reminders ----------
app.get('/api/owner/winback', need('marketing'), (req, res) => {
  const settings = winback.getSettings();
  res.json({ settings, due: winback.dueCustomers(settings.days).length, reminders: winback.listReminders() });
});

app.put('/api/owner/winback', need('marketing'), (req, res) => {
  const settings = winback.saveSettings(req.body);
  res.json({ settings, due: winback.dueCustomers(settings.days).length, reminders: winback.listReminders() });
});

app.post('/api/owner/winback/run', need('marketing'), async (req, res) => {
  res.json(await winback.runWinback());
});

// Delete one sent reminder from the customer's card
app.delete('/api/owner/winback/reminders/:id', need('marketing'), async (req, res) => {
  res.json(await winback.deleteReminders([req.params.id]));
});

// Delete every sent reminder from all cards
app.delete('/api/owner/winback/reminders', need('marketing'), async (req, res) => {
  res.json(await winback.deleteReminders('all'));
});

sales.register(app, { need });
receipts.register(app, { need });
orders.register(app, { need });

winback.startScheduler();

app.listen(3000, () => console.log('✅ Server running: http://localhost:3000/join'));
