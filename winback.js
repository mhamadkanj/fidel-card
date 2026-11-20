// Automatic "we miss you" reminders for customers who haven't come back.
const db = require('./db');
const { sendMessageToCard, changeMessageOnCard, GOAL } = require('./wallet');

const DEFAULTS = {
  enabled: false,
  days: 14,
  hour: 11,
  header: 'Vous nous manquez, {prenom} !',
  body: "Le za'atar commence à se sentir seul. Vous avez {tampons} tampons sur {objectif} : plus que {reste} visites avant votre plat offert.",
};

function getSettings() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'winback'").get();
  return { ...DEFAULTS, ...(row ? JSON.parse(row.value) : {}) };
}

function saveSettings(input) {
  const s = getSettings();
  const next = {
    ...s,
    enabled: Boolean(input.enabled),
    days: Math.min(90, Math.max(1, Number(input.days) || s.days)),
    hour: Math.min(21, Math.max(8, Number(input.hour) || s.hour)),
    header: String(input.header || '').trim().slice(0, 60) || DEFAULTS.header,
    body: String(input.body || '').trim().slice(0, 300) || DEFAULTS.body,
  };
  db.prepare("INSERT INTO settings (key, value) VALUES ('winback', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify(next));
  return next;
}

// {prenom}, {tampons}, {reste}, {objectif} → the customer's real values
function fillIn(text, customer) {
  return text
    .replaceAll('{prenom}', customer.first_name)
    .replaceAll('{tampons}', String(customer.stamps))
    .replaceAll('{reste}', String(Math.max(0, GOAL - customer.stamps)))
    .replaceAll('{objectif}', String(GOAL))
    .replace(/\b([01]) (tampon|visite)s\b/g, '$1 $2'); // "1 tampons" → "1 tampon"
}

// Customers whose last visit is older than X days, and who haven't been reminded since that visit
function dueCustomers(days) {
  return db.prepare(`
    SELECT c.id, c.first_name, c.stamps, c.last_nudge_at, MAX(v.created_at) AS last_visit
    FROM customers c JOIN visits v ON v.customer_id = c.id
    GROUP BY c.id
    HAVING last_visit < datetime('now', ?)
       AND (c.last_nudge_at IS NULL OR c.last_nudge_at < last_visit)
  `).all(`-${days} days`);
}

async function runWinback() {
  const s = getSettings();
  const customers = dueCustomers(s.days);
  const endsAt = new Date(Date.now() + 7 * 86400000).toISOString(); // reminder disappears after a week
  let sent = 0;

  for (const c of customers) {
    const messageId = `winback_${c.id}_${Date.now()}`;
    const header = fillIn(s.header, c);
    const body = fillIn(s.body, c);
    try {
      await sendMessageToCard(c.id, { id: messageId, header, body, endsAt });
      db.prepare('INSERT INTO reminders (customer_id, message_id, header, body) VALUES (?, ?, ?, ?)')
        .run(c.id, messageId, header, body);
      sent++;
    } catch (err) {
      console.warn('⚠️ Reminder not delivered to', c.id, err.response?.status || err.message);
    }
    // Mark as reminded either way, so we don't retry every day
    db.prepare("UPDATE customers SET last_nudge_at = datetime('now') WHERE id = ?").run(c.id);
  }

  console.log(`💌 Win-back reminders: ${sent} sent, ${customers.length - sent} skipped`);
  return { sent, total: customers.length };
}

// Reminders still on cards (newest first)
function listReminders() {
  return db.prepare(`SELECT r.id, r.header, r.body, r.created_at AS at, c.first_name AS firstName
    FROM reminders r JOIN customers c ON c.id = r.customer_id
    WHERE r.status = 'active' ORDER BY r.id DESC LIMIT 30`).all();
}

// Removes reminders from the cards. ids = one or several reminder ids, or 'all'
async function deleteReminders(ids) {
  const rows = ids === 'all'
    ? db.prepare("SELECT * FROM reminders WHERE status = 'active'").all()
    : ids.map((id) => db.prepare("SELECT * FROM reminders WHERE id = ? AND status = 'active'").get(id)).filter(Boolean);

  let removed = 0;
  for (const r of rows) {
    try {
      if (await changeMessageOnCard(r.customer_id, r.message_id, null)) removed++;
    } catch (err) {
      console.warn('⚠️ Reminder not removed from', r.customer_id, err.response?.status || err.message);
    }
    db.prepare("UPDATE reminders SET status = 'deleted' WHERE id = ?").run(r.id);
  }
  return { removed, total: rows.length };
}

// Checks every 10 minutes; sends once a day at the chosen hour
function startScheduler() {
  setInterval(async () => {
    const s = getSettings();
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const lastRun = db.prepare("SELECT value FROM settings WHERE key = 'winback_last_run'").get()?.value;
    if (!s.enabled || now.getHours() !== s.hour || lastRun === today) return;

    db.prepare("INSERT INTO settings (key, value) VALUES ('winback_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(today);
    await runWinback();
  }, 10 * 60 * 1000);
}

module.exports = { getSettings, saveSettings, dueCustomers, runWinback, startScheduler, fillIn, listReminders, deleteReminders };
