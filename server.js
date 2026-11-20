const express = require('express');
const crypto = require('crypto');
const { createSaveLink, setCardStamps, sendMessageToCard, changeMessageOnCard, GOAL } = require('./wallet');
const db = require('./db');

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.static('public'));

// PIN check, with protection against guessing: 5 wrong tries = 5 minutes blocked.
// pinGuard('STAFF_PIN', 'x-staff-pin') protects the cashier, pinGuard('OWNER_PIN', 'x-owner-pin') the dashboard.
const failedTries = new Map();

function pinGuard(envName, headerName) {
  return (req, res, next) => {
    const key = `${envName}:${req.ip}`;
    const entry = failedTries.get(key) || { count: 0, blockedUntil: 0 };

    if (Date.now() < entry.blockedUntil) {
      return res.status(429).json({ error: 'Trop d\'essais. Réessayez dans 5 minutes.' });
    }

    const expected = process.env[envName];
    if (!expected || req.get(headerName) !== expected) {
      entry.count += 1;
      if (entry.count >= 5) {
        entry.count = 0;
        entry.blockedUntil = Date.now() + 5 * 60 * 1000;
      }
      failedTries.set(key, entry);
      return res.status(401).json({ error: 'Code PIN incorrect' });
    }

    failedTries.delete(key);
    next();
  };
}

const staffOnly = pinGuard('STAFF_PIN', 'x-staff-pin');
const ownerOnly = pinGuard('OWNER_PIN', 'x-owner-pin');

async function syncCard(customerId, stamps) {
  try {
    await setCardStamps(customerId, stamps);
  } catch (err) {
    console.warn('⚠️ Google card not updated:', customerId, err.response?.status || err.message);
  }
}

// ---------- Pages ----------
app.get('/join', (req, res) => res.sendFile(__dirname + '/public/join.html'));
app.get('/staff', (req, res) => res.sendFile(__dirname + '/public/staff.html'));
app.get('/dashboard', (req, res) => res.sendFile(__dirname + '/public/dashboard.html'));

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
app.post('/api/login', staffOnly, (req, res) => res.json({ ok: true }));

app.get('/api/customer/:id', staffOnly, (req, res) => {
  const c = db.prepare('SELECT first_name, stamps, rewards FROM customers WHERE id = ?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Client introuvable' });
  res.json({ firstName: c.first_name, stamps: c.stamps, rewards: c.rewards, goal: GOAL });
});

app.post('/api/stamp', staffOnly, async (req, res) => {
  const id = String(req.body.customerId || '').trim();
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!customer) return res.status(404).json({ error: 'Client introuvable' });
  if (customer.stamps >= GOAL) return res.status(400).json({ error: 'Carte pleine : offrez le plat' });

  const cooldown = Number(process.env.STAMP_COOLDOWN_MINUTES ?? 120);
  const recent = db.prepare(
    "SELECT 1 FROM visits WHERE customer_id = ? AND type = 'stamp' AND created_at > datetime('now', ?)"
  ).get(id, `-${cooldown} minutes`);
  if (recent) return res.status(429).json({ error: `Déjà tamponné il y a moins de ${cooldown} min` });

  const stamps = customer.stamps + 1;
  db.prepare('UPDATE customers SET stamps = ? WHERE id = ?').run(stamps, id);
  db.prepare("INSERT INTO visits (customer_id, type) VALUES (?, 'stamp')").run(id);
  await syncCard(id, stamps);

  res.json({ firstName: customer.first_name, stamps, goal: GOAL });
});

app.post('/api/redeem', staffOnly, async (req, res) => {
  const id = String(req.body.customerId || '').trim();
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!customer) return res.status(404).json({ error: 'Client introuvable' });
  if (customer.stamps < GOAL) {
    return res.status(400).json({ error: `Pas encore : ${customer.stamps} / ${GOAL}` });
  }

  db.prepare('UPDATE customers SET stamps = 0, rewards = rewards + 1 WHERE id = ?').run(id);
  db.prepare("INSERT INTO visits (customer_id, type) VALUES (?, 'reward')").run(id);
  await syncCard(id, 0);

  res.json({ firstName: customer.first_name, stamps: 0, goal: GOAL, rewarded: true });
});

// ---------- Owner dashboard API ----------
app.post('/api/owner/login', ownerOnly, (req, res) => res.json({ ok: true }));

app.get('/api/owner/stats', ownerOnly, (req, res) => {
  const one = (sql) => db.prepare(sql).get().n;

  const totals = {
    customers: one('SELECT COUNT(*) AS n FROM customers'),
    visitsWeek: one("SELECT COUNT(*) AS n FROM visits WHERE type = 'stamp' AND created_at > datetime('now', '-7 days')"),
    rewards: one("SELECT COUNT(*) AS n FROM visits WHERE type = 'reward'"),
    returning: one(`SELECT COUNT(*) AS n FROM (
      SELECT customer_id FROM visits WHERE type = 'stamp' GROUP BY customer_id HAVING COUNT(*) > 1)`),
  };

  // visits per day for the last 14 days (days with no visit = 0)
  const rows = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS n FROM visits
    WHERE type = 'stamp' AND created_at >= date('now', '-13 days') GROUP BY day`).all();
  const byDay = Object.fromEntries(rows.map((r) => [r.day, r.n]));
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    daily.push({ day, visits: byDay[day] || 0 });
  }

  const recent = db.prepare(`SELECT c.first_name AS firstName, v.type, v.created_at AS at
    FROM visits v JOIN customers c ON c.id = v.customer_id ORDER BY v.id DESC LIMIT 8`).all();

  const customers = db.prepare(`SELECT id, first_name AS firstName, stamps, rewards, created_at AS joined
    FROM customers ORDER BY created_at DESC LIMIT 50`).all();

  const messages = db.prepare(`SELECT m.id, m.header, m.body, m.sent, m.ends_at AS endsAt, m.customer_id AS toId,
      m.created_at AS at, c.first_name AS toName
    FROM messages m LEFT JOIN customers c ON c.id = m.customer_id
    WHERE m.status = 'active' ORDER BY m.id DESC LIMIT 10`).all();

  res.json({ goal: GOAL, totals, daily, recent, customers, messages });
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
app.post('/api/owner/message', ownerOnly, async (req, res) => {
  const offer = readOffer(req);
  if (offer.error) return res.status(400).json({ error: offer.error });

  const customerId = String(req.body.customerId || '').trim() || null;
  if (customerId && !db.prepare('SELECT 1 FROM customers WHERE id = ?').get(customerId)) {
    return res.status(404).json({ error: 'Client introuvable' });
  }

  // Save first: the database id gives the offer the same id on every card
  const { lastInsertRowid } = db.prepare('INSERT INTO messages (header, body, customer_id, ends_at) VALUES (?, ?, ?, ?)')
    .run(offer.header, offer.body, customerId, offer.endsAt);
  const messageId = `offer_${lastInsertRowid}`;

  const targets = targetsOf(customerId);
  const { done, failed } = await forEachCard(targets, (id) => sendMessageToCard(id, { ...offer, id: messageId }));

  db.prepare('UPDATE messages SET sent = ? WHERE id = ?').run(done, lastInsertRowid);
  res.json({ sent: done, skipped: failed, total: targets.length });
});

// Edit an offer already sent (no new notification)
app.put('/api/owner/message/:id', ownerOnly, async (req, res) => {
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
app.delete('/api/owner/message/:id', ownerOnly, async (req, res) => {
  const saved = db.prepare("SELECT * FROM messages WHERE id = ? AND status = 'active'").get(req.params.id);
  if (!saved) return res.status(404).json({ error: 'Offre introuvable' });

  const messageId = `offer_${saved.id}`;
  const { done } = await forEachCard(targetsOf(saved.customer_id), (id) => changeMessageOnCard(id, messageId, null));

  db.prepare("UPDATE messages SET status = 'deleted' WHERE id = ?").run(saved.id);
  res.json({ removed: done });
});

app.listen(3000, () => console.log('✅ Server running: http://localhost:3000/join'));
