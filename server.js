const express = require('express');
const crypto = require('crypto');
const { createSaveLink, setCardStamps, GOAL } = require('./wallet');
const db = require('./db');

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

function staffOnly(req, res, next) {
  if (req.get('x-staff-pin') !== process.env.STAFF_PIN) {
    return res.status(401).json({ error: 'Code PIN incorrect' });
  }
  next();
}

async function syncCard(customerId, stamps) {
  try {
    await setCardStamps(customerId, stamps);
  } catch (err) {
    console.warn('⚠️ Google card not updated:', customerId, err.response?.status || err.message);
  }
}

app.get('/join', (req, res) => {
    res.send(`<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Zaatar Kitchen</title></head>
<body style="font-family:sans-serif;max-width:420px;margin:40px auto;padding:0 16px">
  <h1>Zaatar Kitchen</h1>
  <p>Votre carte de fidélité : à la 8e visite, le plat principal est offert.</p>
  <form method="POST" action="/join">
    <label>Prénom<br><input name="firstName" required maxlength="40"></label><br><br>
    <label><input type="checkbox" name="consent" required>
      J'accepte que Zaatar Kitchen conserve mon prénom pour gérer ma carte de fidélité.</label><br><br>
    <button>Ajouter à Google Wallet</button>
  </form>
</body></html>`);
});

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

app.get('/customers', (req, res) => {
  res.json(db.prepare('SELECT * FROM customers ORDER BY created_at DESC').all());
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
app.get('/staff', (req, res) => {
  res.send(`<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Caisse — Zaatar Kitchen</title>
<script src="https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js"></script></head>
<body style="font-family:sans-serif;max-width:420px;margin:40px auto;padding:0 16px">
  <h1>Caisse</h1>
  <label>Code PIN<br><input id="pin" type="password" inputmode="numeric"></label><br><br>

  <button onclick="startScan()" style="padding:12px 20px;width:100%">📷 Scanner la carte</button>
  <div id="reader" style="margin-top:12px"></div>

  <label>Code client<br><input id="code" placeholder="c_..." style="width:100%"></label><br><br>
  <button onclick="send('/api/stamp')" style="padding:12px 20px">+1 tampon</button>
  <button onclick="send('/api/redeem')" style="padding:12px 20px">Offrir le plat</button>
  <p id="result" style="font-size:20px;margin-top:24px"></p>
<script>
const pinInput = document.getElementById('pin');
pinInput.value = sessionStorage.getItem('pin') || '';
pinInput.addEventListener('input', () => sessionStorage.setItem('pin', pinInput.value));

let scanner = null;

async function startScan() {
  const out = document.getElementById('result');
  if (!scanner) scanner = new Html5Qrcode('reader');
  try {
    await scanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: 220 },
      async (text) => {
        await scanner.stop();
        if (!text.startsWith('c_')) { out.textContent = '❌ Ce QR code n\\'est pas une carte'; return; }
        document.getElementById('code').value = text;
        out.textContent = '📇 Carte lue : ' + text;
      }
    );
  } catch (err) {
    out.textContent = '❌ Caméra indisponible : ' + err;
  }
}

async function send(url) {
  const out = document.getElementById('result');
  out.textContent = '…';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-staff-pin': pinInput.value },
    body: JSON.stringify({ customerId: document.getElementById('code').value.trim() }),
  });
  const data = await res.json();
  if (!res.ok) { out.textContent = '❌ ' + data.error; return; }
  out.textContent = data.rewarded
    ? '🎉 Plat offert à ' + data.firstName + ' — carte remise à 0'
    : '✅ ' + data.firstName + ' : ' + data.stamps + ' / ' + data.goal;
  document.getElementById('code').value = '';
}
</script>
</body></html>`);
});

app.listen(3000, () => console.log('✅ Server running: http://localhost:3000/join'));