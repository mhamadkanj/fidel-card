// The restaurant's team: one personal PIN per person, and what each person can see.
//
// Security:
// - PINs are never stored as plain text: scrypt hash + a random salt per person.
// - Logging in gives a session token (valid 12 h). The PIN is not sent again after login.
// - 5 wrong PINs from the same device = blocked 5 minutes.
// - Removing a person ends their sessions at once.
const crypto = require('node:crypto');
const db = require('./db');

// What can be given to a person. The owner has everything + the Équipe page.
const PERMS = {
  caisse: 'Scanner les cartes et prendre les commandes',
  commandes: 'Voir les commandes et encaisser les clients',
  reception: 'Recevoir l\'argent des serveurs (caisse)',
  tickets: 'Imprimer et envoyer les tickets',
  reglages: 'Plats, ticket et QR codes',
  pilotage: 'Aperçu, ventes et clients',
  marketing: 'Offres et relances',
};
const SESSION_HOURS = 12;

db.exec(`
  CREATE TABLE IF NOT EXISTS team (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    is_owner      INTEGER NOT NULL DEFAULT 0,
    perms         TEXT NOT NULL DEFAULT '[]',
    pin_salt      TEXT NOT NULL,
    pin_hash      TEXT NOT NULL,
    active        INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    member_id   INTEGER NOT NULL REFERENCES team(id),
    expires_at  TEXT NOT NULL
  );
`);

// "Who did it": the person who gave the stamp, took the order, sent the offer
for (const table of ['visits', 'orders', 'messages']) {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN staff_id INTEGER`); } catch { /* already there */ }
}

// ---------- PINs ----------
function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return { salt, hash };
}

function pinMatches(pin, member) {
  const { hash } = hashPin(pin, member.pin_salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(member.pin_hash, 'hex'));
}

function activeMembers() {
  return db.prepare('SELECT * FROM team WHERE active = 1').all();
}

function findByPin(pin) {
  return activeMembers().find((m) => pinMatches(pin, m)) || null;
}

// 4 to 6 digits, not too easy to guess, and not already used by someone else
function checkPin(pin, exceptId = null) {
  const p = String(pin || '');
  if (!/^\d{4,6}$/.test(p)) return 'Le code PIN doit avoir 4 à 6 chiffres.';
  if (/^(\d)\1+$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p)) {
    return 'Ce code est trop facile à deviner. Choisissez-en un autre.';
  }
  if (activeMembers().some((m) => m.id !== exceptId && pinMatches(p, m))) {
    return 'Ce code est déjà utilisé par une autre personne.';
  }
  return null;
}

function cleanPerms(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter((p) => p in PERMS))];
}

function publicMember(m) {
  return {
    id: m.id,
    name: m.name,
    isOwner: !!m.is_owner,
    perms: m.is_owner ? [...Object.keys(PERMS), 'equipe'] : JSON.parse(m.perms),
    lastLoginAt: m.last_login_at,
    createdAt: m.created_at,
  };
}

// First start: turn the old PINs from .env into the first two people
function seedFromEnv() {
  if (db.prepare('SELECT COUNT(*) AS n FROM team').get().n > 0) return;
  const add = (name, isOwner, perms, pin) => {
    const { salt, hash } = hashPin(pin);
    db.prepare('INSERT INTO team (name, is_owner, perms, pin_salt, pin_hash) VALUES (?, ?, ?, ?, ?)')
      .run(name, isOwner ? 1 : 0, JSON.stringify(perms), salt, hash);
  };
  if (process.env.OWNER_PIN) add('Gérant', true, [], process.env.OWNER_PIN);
  if (process.env.STAFF_PIN) add('Caisse', false, ['caisse'], process.env.STAFF_PIN);
  if (process.env.OWNER_PIN) console.log('👥 Équipe créée à partir des codes PIN du fichier .env');
}
seedFromEnv();

// ---------- sessions ----------
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function newSession(memberId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT INTO sessions (token_hash, member_id, expires_at) VALUES (?, ?, datetime('now', ?))")
    .run(sha(token), memberId, `+${SESSION_HOURS} hours`);
  db.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')").run();
  return token;
}

function memberOfToken(token) {
  if (!token) return null;
  return db.prepare(`SELECT t.* FROM sessions s JOIN team t ON t.id = s.member_id
    WHERE s.token_hash = ? AND s.expires_at > datetime('now') AND t.active = 1`).get(sha(token)) || null;
}

function can(member, perm) {
  if (member.is_owner) return true;
  const perms = JSON.parse(member.perms);
  return [].concat(perm).some((p) => perms.includes(p));
}

// Route guard. need('caisse'), need(['pilotage', 'marketing']) = one of them, need('owner')
function need(perm) {
  return (req, res, next) => {
    const token = (req.get('authorization') || '').replace(/^Bearer /, '');
    const member = memberOfToken(token);
    if (!member) return res.status(401).json({ error: 'Session terminée. Entrez votre code PIN.' });
    const allowed = perm === null || (perm === 'owner' ? !!member.is_owner : can(member, perm));
    if (!allowed) {
      return res.status(403).json({ error: 'Vous n\'avez pas accès à cette partie.' });
    }
    req.member = member;
    next();
  };
}

// ---------- routes ----------
const failedTries = new Map();

function register(app) {
  app.post('/api/login', (req, res) => {
    const key = req.ip;
    const entry = failedTries.get(key) || { count: 0, blockedUntil: 0 };
    if (Date.now() < entry.blockedUntil) {
      return res.status(429).json({ error: 'Trop d\'essais. Réessayez dans 5 minutes.' });
    }
    const member = findByPin(req.body.pin);
    if (!member) {
      entry.count += 1;
      if (entry.count >= 5) { entry.count = 0; entry.blockedUntil = Date.now() + 5 * 60 * 1000; }
      failedTries.set(key, entry);
      return res.status(401).json({ error: 'Code PIN incorrect' });
    }
    failedTries.delete(key);
    db.prepare("UPDATE team SET last_login_at = datetime('now') WHERE id = ?").run(member.id);
    res.json({ token: newSession(member.id), member: publicMember(member) });
  });

  app.get('/api/me', need(null), (req, res) => res.json({ member: publicMember(req.member) }));

  app.post('/api/logout', (req, res) => {
    const token = (req.get('authorization') || '').replace(/^Bearer /, '');
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
    res.json({ ok: true });
  });

  // Équipe page (owner only)
  app.get('/api/team', need('owner'), (req, res) => {
    res.json({ perms: PERMS, team: activeMembers().map(publicMember), me: req.member.id });
  });

  app.post('/api/team', need('owner'), (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 40);
    if (!name) return res.status(400).json({ error: 'Indiquez le prénom.' });
    const perms = cleanPerms(req.body.perms);
    if (perms.length === 0) return res.status(400).json({ error: 'Choisissez au moins un accès.' });
    const problem = checkPin(req.body.pin);
    if (problem) return res.status(400).json({ error: problem });
    const { salt, hash } = hashPin(req.body.pin);
    db.prepare('INSERT INTO team (name, perms, pin_salt, pin_hash) VALUES (?, ?, ?, ?)')
      .run(name, JSON.stringify(perms), salt, hash);
    res.json({ ok: true });
  });

  app.put('/api/team/:id', need('owner'), (req, res) => {
    const m = db.prepare('SELECT * FROM team WHERE id = ? AND active = 1').get(req.params.id);
    if (!m) return res.status(404).json({ error: 'Personne introuvable' });
    const name = String(req.body.name || m.name).trim().slice(0, 40);
    let perms = JSON.parse(m.perms);
    if (!m.is_owner && req.body.perms) {
      perms = cleanPerms(req.body.perms);
      if (perms.length === 0) return res.status(400).json({ error: 'Choisissez au moins un accès.' });
    }
    db.prepare('UPDATE team SET name = ?, perms = ? WHERE id = ?').run(name, JSON.stringify(perms), m.id);
    if (req.body.pin) {
      const problem = checkPin(req.body.pin, m.id);
      if (problem) return res.status(400).json({ error: problem });
      const { salt, hash } = hashPin(req.body.pin);
      db.prepare('UPDATE team SET pin_salt = ?, pin_hash = ? WHERE id = ?').run(salt, hash, m.id);
      // a new PIN logs the person out everywhere, except the owner changing their own
      db.prepare('DELETE FROM sessions WHERE member_id = ? AND member_id != ?').run(m.id, req.member.id);
    }
    res.json({ ok: true });
  });

  // Someone leaves: their PIN stops working at once. Their name stays in the history.
  app.delete('/api/team/:id', need('owner'), (req, res) => {
    const m = db.prepare('SELECT * FROM team WHERE id = ? AND active = 1').get(req.params.id);
    if (!m) return res.status(404).json({ error: 'Personne introuvable' });
    if (m.is_owner) return res.status(400).json({ error: 'Le compte du gérant ne peut pas être supprimé.' });
    db.prepare('UPDATE team SET active = 0 WHERE id = ?').run(m.id);
    db.prepare('DELETE FROM sessions WHERE member_id = ?').run(m.id);
    res.json({ ok: true });
  });
}

module.exports = { register, need, can, PERMS };
