// Receipts ("notes"): printed on request, or kept on the customer's phone.
//
// French rules (DGCCRF): since 1 Aug 2023 tickets are given on request, but a restaurant
// note is required from 25 € TTC. A digital ticket is allowed (link, QR code, or stored on
// a loyalty account). A note shows: name + address, date, each line with quantity and
// price, total HT and TTC.
// This app is NOT a certified till (NF525): payments still go through the restaurant's till.
const crypto = require('node:crypto');
const db = require('./db');
const { GOAL, sendReceiptToCard } = require('./wallet');

// VAT per dish (France, restaurant): 10 % food eaten on site, 5.5 % some take-away, 20 % alcohol
const VAT_RATES = [10, 5.5, 20];
try { db.exec('ALTER TABLE menu_items ADD COLUMN vat_rate REAL NOT NULL DEFAULT 10'); } catch { /* already there */ }
try { db.exec('ALTER TABLE order_items ADD COLUMN vat_rate REAL'); } catch { /* already there */ }
try { db.exec('ALTER TABLE orders ADD COLUMN receipt_token TEXT'); } catch { /* already there */ }
try { db.exec('ALTER TABLE orders ADD COLUMN receipt_sent_at TEXT'); } catch { /* already there */ }

const DEFAULTS = {
  name: 'Zaatar Kitchen',
  address: '6 Rue des 3 Fontanot\n92000 Nanterre',
  siret: '',
  vatNumber: '',
  footer: 'Merci et à bientôt !',
  autoSend: false,
};

function getSettings() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'receipt'").get();
  return { ...DEFAULTS, ...(row ? JSON.parse(row.value) : {}) };
}

function saveSettings(body) {
  const clean = (v, max) => String(v ?? '').trim().slice(0, max);
  const next = {
    name: clean(body.name, 60) || DEFAULTS.name,
    address: clean(body.address, 160),
    siret: clean(body.siret, 20),
    vatNumber: clean(body.vatNumber, 20),
    footer: clean(body.footer, 120),
    autoSend: body.autoSend === true,
  };
  const digits = next.siret.replace(/\s/g, '');
  if (digits && !/^(\d{9}|\d{14})$/.test(digits)) return { error: 'Le SIRET doit avoir 14 chiffres (ou le SIREN 9 chiffres).' };
  db.prepare("INSERT INTO settings (key, value) VALUES ('receipt', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify(next));
  return next;
}

const baseUrl = () => process.env.BASE_URL || 'http://localhost:3000';

// Each receipt gets a long random link, so nobody can guess someone else's ticket
function tokenFor(orderId) {
  const row = db.prepare('SELECT receipt_token FROM orders WHERE id = ?').get(orderId);
  if (!row) return null;
  if (row.receipt_token) return row.receipt_token;
  const token = crypto.randomBytes(16).toString('base64url');
  db.prepare('UPDATE orders SET receipt_token = ? WHERE id = ?').run(token, orderId);
  return token;
}

// Everything needed to draw the ticket
function receiptOf(orderId) {
  const o = db.prepare(`SELECT o.*, c.first_name AS firstName, c.stamps, t.name AS staffName
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN team t ON t.id = o.staff_id
    WHERE o.id = ?`).get(orderId);
  if (!o) return null;
  const items = db.prepare(`SELECT oi.name, oi.qty, oi.price_cents AS priceCents,
      COALESCE(oi.vat_rate, m.vat_rate, 10) AS vatRate
    FROM order_items oi LEFT JOIN menu_items m ON m.id = oi.menu_item_id WHERE oi.order_id = ? ORDER BY oi.id`).all(orderId);

  // Prices are TTC: work out HT and VAT for each rate
  const byRate = {};
  for (const i of items) byRate[i.vatRate] = (byRate[i.vatRate] || 0) + i.priceCents * i.qty;
  const vat = Object.entries(byRate).map(([rate, ttc]) => {
    const ht = Math.round(ttc / (1 + Number(rate) / 100));
    return { rate: Number(rate), ttcCents: ttc, htCents: ht, vatCents: ttc - ht };
  }).sort((a, b) => a.rate - b.rate);

  const token = tokenFor(orderId);
  return {
    id: o.id,
    number: String(o.id).padStart(6, '0'),
    at: o.created_at.replace(' ', 'T') + 'Z',
    label: o.label,
    staffName: o.staffName,
    customer: o.customer_id ? { id: o.customer_id, firstName: o.firstName, stamps: o.stamps, goal: GOAL } : null,
    items,
    totalCents: o.total_cents,
    htCents: vat.reduce((s, v) => s + v.htCents, 0),
    vat,
    sentAt: o.receipt_sent_at,
    url: `${baseUrl()}/r/${token}`,
    joinUrl: `${baseUrl()}/join`,
    shop: getSettings(),
  };
}

// Puts the ticket on the customer's Wallet card: a "Mon dernier ticket" link and a short
// message. Free, and it does NOT use one of the 3 daily notifications.
async function sendToCard(orderId) {
  const r = receiptOf(orderId);
  if (!r) return { ok: false, error: 'Commande introuvable' };
  if (!r.customer) return { ok: false, error: 'Cette commande n\'a pas de carte de fidélité.' };
  const total = (r.totalCents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const day = new Date(r.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  try {
    await sendReceiptToCard(r.customer.id, {
      url: r.url,
      header: `Votre ticket du ${day} : ${total}`,
      body: `Merci ${r.customer.firstName} ! Retrouvez le détail dans « Mon dernier ticket », en bas de la carte.`,
    });
    db.prepare("UPDATE orders SET receipt_sent_at = datetime('now') WHERE id = ?").run(orderId);
    return { ok: true };
  } catch (err) {
    console.log('⚠️ Ticket non envoyé sur la carte:', err.message);
    return { ok: false, error: 'La carte n\'a pas pu être mise à jour (carte pas encore enregistrée dans Wallet ?).' };
  }
}

function register(app, { need }) {
  app.get('/r/:token', (req, res) => res.sendFile(__dirname + '/public/receipt.html'));

  // The customer's e-ticket (from the QR code or the link on the card)
  app.get('/api/public/receipt/:token', (req, res) => {
    const row = db.prepare('SELECT id FROM orders WHERE receipt_token = ?').get(String(req.params.token));
    if (!row) return res.status(404).json({ error: 'Ticket introuvable' });
    const r = receiptOf(row.id);
    delete r.sentAt;
    if (r.customer) delete r.customer.id;
    res.json(r);
  });

  app.get('/api/receipt/:id', need('tickets'), (req, res) => {
    const r = receiptOf(Number(req.params.id));
    if (!r) return res.status(404).json({ error: 'Commande introuvable' });
    res.json(r);
  });

  app.post('/api/receipt/:id/send', need('tickets'), async (req, res) => {
    const result = await sendToCard(Number(req.params.id));
    if (!result.ok) return res.status(400).json({ error: result.error });
    res.json(result);
  });

  app.get('/api/owner/receipt', need('reglages'), (req, res) => res.json({ settings: getSettings(), vatRates: VAT_RATES }));
  app.put('/api/owner/receipt', need('reglages'), (req, res) => {
    const next = saveSettings(req.body);
    if (next.error) return res.status(400).json({ error: next.error });
    res.json({ settings: next });
  });
}

module.exports = { register, sendToCard, getSettings, VAT_RATES };
