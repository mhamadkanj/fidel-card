const express = require('express');
const crypto = require('crypto');
const { createSaveLink } = require('./wallet');
const db = require('./db');

const app = express();
app.use(express.urlencoded({ extended: false }));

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

app.listen(3000, () => console.log('✅ Server running: http://localhost:3000/join'));