const $ = (id) => document.getElementById(id);
const pin = $('pin');
const MAX_PIN = 8;

// ---------- server calls ----------
async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-pin': pin.value },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !$('app').hidden) lock('Code PIN incorrect. Entrez-le à nouveau.');
  if (!res.ok) throw new Error(data.error || 'Erreur du serveur');
  return data;
}

// ---------- lock screen ----------
function drawDots() {
  $('dots').replaceChildren(...[...pin.value].map(() => document.createElement('span')));
}

function lock(message) {
  sessionStorage.removeItem('pin');
  role = null;
  stopScan();
  if (typeof clearCustomer === 'function') { clearCart(); clearCustomer(); }
  pin.value = '';
  drawDots();
  $('app').hidden = true;
  $('lock').hidden = false;
  $('lockMsg').textContent = message || '';
}

async function tryLogin() {
  if (!pin.value) return;
  try {
    const r = await call('POST', '/api/login');
    role = r.role;
    sessionStorage.setItem('pin', pin.value);
    applyRole();
    $('lock').hidden = true;
    $('app').hidden = false;
    showView();
    loadMenu();
    if (role === 'owner') {
      loadStats();
      loadWinback();
    }
  } catch (err) {
    $('dots').classList.remove('shake');
    void $('dots').offsetWidth;
    $('dots').classList.add('shake');
    pin.value = '';
    drawDots();
    $('lockMsg').textContent = err.message;
  }
}

function press(key) {
  if (key === 'ok') return tryLogin();
  if (key === 'del') pin.value = pin.value.slice(0, -1);
  else if (pin.value.length < MAX_PIN) pin.value += key;
  $('lockMsg').textContent = '';
  drawDots();
}

$('keypad').addEventListener('click', (e) => {
  const key = e.target.closest('button')?.dataset.k;
  if (key) press(key);
});
document.addEventListener('keydown', (e) => {
  if ($('lock').hidden) return;
  if (/^[0-9]$/.test(e.key)) press(e.key);
  else if (e.key === 'Backspace') press('del');
  else if (e.key === 'Enter') press('ok');
});
$('lockBtn').addEventListener('click', () => lock());

// ---------- sections (sidebar menu) ----------
const VIEWS = ['caisse', 'menu', 'apercu', 'ventes', 'clients', 'offres', 'relances', 'plats', 'qr'];
const OWNER_VIEWS = ['apercu', 'ventes', 'clients', 'offres', 'relances', 'plats', 'qr'];
let role = null;

// Staff only see the till; the owner sees everything
function applyRole() {
  document.querySelectorAll('.side-nav [data-owner]').forEach((a) => { a.hidden = role !== 'owner'; });
  $('roleLabel').textContent = role === 'owner' ? 'Gérant' : 'Équipe';
  document.querySelector('.shell').classList.toggle('staff-only', role !== 'owner');
}

function showView() {
  let name = location.hash.slice(1);
  if (!VIEWS.includes(name)) name = role === 'owner' ? 'apercu' : 'caisse';
  if (role !== 'owner' && OWNER_VIEWS.includes(name)) name = 'caisse';
  if (name !== 'caisse') stopScan();
  closeMore();
  VIEWS.forEach((v) => { $(`view-${v}`).hidden = v !== name; });
  if (name === 'ventes') loadSales();
  if (name === 'plats') loadMenuAdmin();
  if (name === 'qr') loadQr();
  if (name === 'menu') { if (mbIndex >= menu.length) mbIndex = 0; mbQty = 1; drawBrowser(true); }
  document.querySelectorAll('.side-nav a').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', showView);

// On phones, less-used sections live behind "Plus"
function closeMore() {
  document.querySelector('.shell').classList.remove('more-open');
  $('moreBtn').setAttribute('aria-expanded', 'false');
}
$('moreBtn').addEventListener('click', () => {
  const open = document.querySelector('.shell').classList.toggle('more-open');
  $('moreBtn').setAttribute('aria-expanded', String(open));
});

// ---------- helpers ----------
const money = (cents, digits = 2) => (cents / 100).toLocaleString('fr-FR', {
  style: 'currency', currency: 'EUR',
  minimumFractionDigits: digits === 2 && Math.round(cents) % 100 !== 0 ? 2 : 0,
  maximumFractionDigits: digits,
});
const toDate = (t) => new Date(t.includes('T') ? t : t.replace(' ', 'T') + 'Z');
let lastMessages = [];
let editing = null;
const fmtDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
const fmtWhen = (sqlTime) => toDate(sqlTime).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtDate = (sqlTime) => toDate(sqlTime).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------- chart: one bar per day ----------
function drawChart(daily) {
  const chart = $('chart');
  chart.replaceChildren();
  const max = Math.max(1, ...daily.map((d) => d.visits));
  const tip = $('tip');

  daily.forEach((d, i) => {
    const col = el('div', 'col');
    const track = el('div', 'track');
    const bar = el('div', 'vbar' + (d.visits === 0 ? ' zero' : ''));
    bar.style.height = d.visits === 0 ? '2px' : `${(d.visits / max) * 100}%`;
    track.append(bar);
    const every = chart.clientWidth < 520 ? 4 : 2;
    const label = el('span', 'day');
    if ((daily.length - 1 - i) % every === 0) label.append(el('span', '', fmtDay(d.day)));
    col.append(track, label);

    col.addEventListener('mouseenter', () => {
      tip.textContent = `${fmtDay(d.day)} : ${d.visits} visite${d.visits > 1 ? 's' : ''}`;
      tip.hidden = false;
      const box = col.getBoundingClientRect();
      const host = chart.parentElement.getBoundingClientRect();
      tip.style.left = `${box.left - host.left + box.width / 2}px`;
      tip.style.top = `${track.getBoundingClientRect().top - host.top + track.offsetHeight - bar.offsetHeight - 8}px`;
      col.classList.add('hover');
    });
    col.addEventListener('mouseleave', () => { tip.hidden = true; col.classList.remove('hover'); });
    chart.append(col);
  });

  const total = daily.reduce((sum, d) => sum + d.visits, 0);
  chart.setAttribute('aria-label', `Visites par jour sur 14 jours : ${total} au total, maximum ${max} en un jour.`);
}

// ---------- load everything ----------
async function loadStats() {
  const data = await call('GET', '/api/owner/stats');
  goal = data.goal;
  const t = data.totals;
  $('tCustomers').textContent = t.customers;
  $('tWeek').textContent = t.visitsWeek;
  $('tReturning').textContent = t.returning;
  $('tRewards').textContent = t.rewards;

  drawChart(data.daily);
  drawValue(data.value);

  $('feed').replaceChildren(...(data.recent.length ? data.recent.map((r) => {
    const li = el('li');
    li.append(
      el('span', 'dot ' + (r.type === 'reward' ? 'gift' : 'stamp')),
      el('span', 'feed-text', r.type === 'reward' ? `${r.firstName} a reçu son plat offert` : `${r.firstName} a reçu un tampon`),
      el('span', 'feed-time', fmtWhen(r.at)),
    );
    return li;
  }) : [el('li', 'empty-line', 'Aucune visite pour le moment.')]));

  $('people').replaceChildren(...data.customers.map((c) => {
    const tr = el('tr');
    const action = el('td');
    const notify = el('button', 'link-btn', 'Notifier');
    notify.type = 'button';
    notify.addEventListener('click', () => pickTarget(c.id));
    action.append(notify);
    tr.append(
      el('td', 'name-cell', c.firstName),
      el('td', '', `${c.stamps} / ${data.goal}`),
      el('td', '', String(c.rewards)),
      el('td', '', c.spentCents ? money(c.spentCents) : '–'),
      el('td', '', fmtDate(c.joined)),
      action,
    );
    return tr;
  }));

  $('clientsCount').textContent = `${data.totals.customers} client${data.totals.customers > 1 ? 's' : ''} inscrit${data.totals.customers > 1 ? 's' : ''} à la carte.`;
  filterPeople();

  // "Pour qui" list: everyone + each customer
  const select = $('oTarget');
  const keep = select.value;
  select.replaceChildren(new Option('Tous les clients', ''), ...data.customers.map((c) => new Option(c.firstName, c.id)));
  select.value = data.customers.some((c) => c.id === keep) ? keep : '';
  updateSendLabel();

  lastMessages = data.messages;
  if (data.messages.length === 0) {
    $('history').replaceChildren(el('li', 'empty-line', 'Aucune offre envoyée pour le moment.'));
  } else $('history').replaceChildren(...data.messages.map((m) => {
    const li = el('li');
    const who = m.toName ? `à ${m.toName}` : 'à tous';
    const expired = m.endsAt && new Date(m.endsAt) < new Date();
    const until = !m.endsAt ? 'sans date de fin' : expired ? 'expirée' : `jusqu'au ${fmtWhen(m.endsAt)}`;

    const actions = el('div', 'row-actions');
    const edit = el('button', 'link-btn', 'Modifier');
    edit.type = 'button';
    edit.addEventListener('click', () => startEdit(m));
    const del = el('button', 'link-btn', 'Supprimer');
    del.type = 'button';
    del.addEventListener('click', () => askDelete(m, del));
    actions.append(edit, del);

    li.className = expired ? 'expired' : '';
    li.append(
      el('strong', '', m.header),
      el('span', '', m.body),
      el('small', '', `Envoyée ${who} le ${fmtWhen(m.at)} · ${m.sent} carte${m.sent > 1 ? 's' : ''} · ${until}`),
      actions,
    );
    return li;
  }));
}

// ---------- send an offer ----------
function updateSendLabel() {
  if (editing) return;
  const select = $('oTarget');
  $('oSend').textContent = select.value
    ? `Envoyer à ${select.options[select.selectedIndex].text}`
    : 'Envoyer à tous les clients';
}
$('oTarget').addEventListener('change', updateSendLabel);

function pickTarget(customerId) {
  if (editing) resetForm();
  location.hash = 'offres';
  showView();
  $('oTarget').value = customerId;
  updateSendLabel();
  $('offerForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('oHeader').focus({ preventScroll: true });
}

// Duration choice → end date (end of that day, local time)
function endsAtFromChoice(value) {
  if (value === '') return null;
  if (value === 'keep') return editing.endsAt;
  const end = new Date();
  end.setDate(end.getDate() + Number(value));
  end.setHours(23, 59, 0, 0);
  return end.toISOString();
}

function resetForm() {
  editing = null;
  $('offerTitle').textContent = 'Envoyer une offre';
  $('oHeader').value = '';
  $('oBody').value = '';
  $('oTarget').disabled = false;
  const keep = $('oDuration').querySelector('option[value="keep"]');
  if (keep) keep.remove();
  $('oDuration').value = '';
  $('oCancel').hidden = true;
  updateSendLabel();
}

function startEdit(m) {
  editing = m;
  $('offerTitle').textContent = 'Modifier l\'offre';
  $('oHeader').value = m.header;
  $('oBody').value = m.body;
  $('oTarget').value = m.toId || '';
  $('oTarget').disabled = true;
  const old = $('oDuration').querySelector('option[value="keep"]');
  if (old) old.remove();
  if (m.endsAt) {
    $('oDuration').prepend(new Option(`Garder : jusqu'au ${fmtWhen(m.endsAt)}`, 'keep'));
    $('oDuration').value = 'keep';
  } else {
    $('oDuration').value = '';
  }
  $('oSend').textContent = 'Enregistrer les modifications';
  $('oCancel').hidden = false;
  $('offerMsg').textContent = '';
  $('offerForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('oHeader').focus({ preventScroll: true });
}
$('oCancel').addEventListener('click', resetForm);

// Delete needs two clicks, so nothing is deleted by accident
function askDelete(m, button) {
  if (button.dataset.armed) return deleteOffer(m);
  button.dataset.armed = '1';
  button.textContent = 'Confirmer la suppression';
  button.classList.add('danger');
  setTimeout(() => {
    delete button.dataset.armed;
    button.textContent = 'Supprimer';
    button.classList.remove('danger');
  }, 4000);
}

async function deleteOffer(m) {
  const out = $('offerMsg');
  out.className = 'msg';
  out.textContent = 'Suppression…';
  try {
    const r = await call('DELETE', `/api/owner/message/${m.id}`);
    if (editing && editing.id === m.id) resetForm();
    out.className = 'msg good';
    out.textContent = `Offre supprimée de ${r.removed} carte${r.removed > 1 ? 's' : ''}.`;
    loadStats();
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  }
}

$('offerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('offerMsg');
  const header = $('oHeader').value.trim();
  const body = $('oBody').value.trim();
  if (!header || !body) {
    out.className = 'msg bad';
    out.textContent = 'Ajoutez un titre et un message.';
    return;
  }
  const endsAt = endsAtFromChoice($('oDuration').value);
  out.className = 'msg';
  out.textContent = editing ? 'Enregistrement…' : 'Envoi…';
  try {
    if (editing) {
      const r = await call('PUT', `/api/owner/message/${editing.id}`, { header, body, endsAt });
      out.className = 'msg good';
      out.textContent = `Offre modifiée sur ${r.updated} carte${r.updated > 1 ? 's' : ''}.`;
    } else {
      const r = await call('POST', '/api/owner/message', { header, body, endsAt, customerId: $('oTarget').value });
      out.className = r.sent > 0 ? 'msg good' : 'msg bad';
      out.textContent = r.skipped === 0
        ? `Envoyée sur ${r.sent} carte${r.sent > 1 ? 's' : ''}.`
        : `Envoyée sur ${r.sent} carte${r.sent > 1 ? 's' : ''}. ` + (r.skipped > 1
          ? `${r.skipped} clients n'ont pas encore enregistré leur carte.`
          : `1 client n'a pas encore enregistré sa carte.`);
    }
    resetForm();
    loadStats();
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  }
});

// ---------- what the card brought you ----------
const euros = (n, digits = 0) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: digits });

// Calculated automatically from the orders entered at the till: nothing to type
function drawValue(v) {
  const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

  // Real amounts: orders of customers with a loyalty card
  if (v.memberOrders30 > 0) {
    $('vLabel').textContent = 'Ce que vos clients fidèles ont dépensé ces 30 derniers jours';
    $('vAmount').textContent = money(v.memberCents30, 0);
    $('vDetail').textContent = `${plural(v.memberOrders30, 'commande')} de clients avec la carte, saisie${v.memberOrders30 > 1 ? 's' : ''} à la caisse.`;
    $('vReturning').textContent = money(v.returningCents30, 0);
    $('vAll').textContent = money(v.memberCentsAll, 0);
    $('vSide').hidden = false;
    return;
  }

  // No card orders yet, but we know the average bill from other orders: estimate
  if (v.avgTicketCents && v.returnVisits30 > 0) {
    $('vLabel').textContent = 'Estimation pour les 30 derniers jours';
    $('vAmount').textContent = '≈ ' + money(v.returnVisits30 * v.avgTicketCents, 0);
    $('vDetail').textContent = `${plural(v.returnVisits30, 'visite')} de clients revenus × ${money(v.avgTicketCents)} de ticket moyen (calculé sur vos commandes). Le montant exact s'affichera dès que la caisse saisit les commandes des clients avec carte.`;
    $('vSide').hidden = true;
    return;
  }

  // Nothing yet
  $('vLabel').textContent = 'Ce que vos clients fidèles ont dépensé ces 30 derniers jours';
  $('vAmount').textContent = '–';
  $('vDetail').textContent = 'Le montant s\'affichera ici tout seul dès que la caisse saisit les commandes des clients avec carte.';
  $('vSide').hidden = true;
}

// ---------- automatic "we miss you" reminder ----------
let goal = 8;
let lastField = null;
const sample = { prenom: 'Karim', tampons: 5 };

function fillPreview(text) {
  return text
    .replaceAll('{prenom}', sample.prenom)
    .replaceAll('{tampons}', String(sample.tampons))
    .replaceAll('{reste}', String(goal - sample.tampons))
    .replaceAll('{objectif}', String(goal))
    .replace(/\b([01]) (tampon|visite)s\b/g, '$1 $2');
}

function drawPreview() {
  $('wbPrevH').textContent = fillPreview($('wbHeader').value);
  $('wbPrevB').textContent = fillPreview($('wbBody').value);
}

function showDue(due, settings) {
  $('dueBadge').hidden = due === 0;
  $('dueBadge').textContent = due;
  const days = `${settings.days} jour${settings.days > 1 ? 's' : ''}`;
  $('wbDue').textContent = due === 0
    ? 'Personne à relancer pour le moment.'
    : `${due} client${due > 1 ? 's' : ''} à relancer : absent${due > 1 ? 's' : ''} depuis ${days} ou plus, pas encore relancé${due > 1 ? 's' : ''}.`;
}

function drawReminders(reminders) {
  $('wbClear').hidden = reminders.length === 0;
  $('wbList').replaceChildren(...(reminders.length ? reminders.map((r) => {
    const li = el('li');
    const del = el('button', 'link-btn', 'Supprimer');
    del.type = 'button';
    del.addEventListener('click', () => confirmTwice(del, 'Supprimer', () => removeReminders(`/api/owner/winback/reminders/${r.id}`)));
    const actions = el('div', 'row-actions');
    actions.append(del);
    li.append(
      el('strong', '', r.header),
      el('span', '', r.body),
      el('small', '', `Envoyée à ${r.firstName} le ${fmtWhen(r.at)}`),
      actions,
    );
    return li;
  }) : [el('li', 'empty-line', 'Aucune relance sur les cartes pour le moment.')]));
}

// Asks for a second click before doing something that can't be undone
function confirmTwice(button, label, action) {
  if (button.dataset.armed) return action();
  button.dataset.armed = '1';
  button.textContent = 'Confirmer la suppression';
  button.classList.add('danger');
  setTimeout(() => {
    delete button.dataset.armed;
    button.textContent = label;
    button.classList.remove('danger');
  }, 4000);
}

async function removeReminders(url) {
  const out = $('wbMsg');
  out.className = 'msg';
  out.textContent = 'Suppression…';
  try {
    const r = await call('DELETE', url);
    out.className = 'msg good';
    out.textContent = r.total === 0
      ? 'Rien à supprimer.'
      : `Relance supprimée de ${r.removed} carte${r.removed > 1 ? 's' : ''}.`;
    loadWinback();
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  }
}

$('wbClear').addEventListener('click', () =>
  confirmTwice($('wbClear'), 'Tout supprimer', () => removeReminders('/api/owner/winback/reminders')));

async function loadWinback() {
  const { settings, due, reminders } = await call('GET', '/api/owner/winback');
  drawReminders(reminders);
  $('wbOn').checked = settings.enabled;
  $('wbDays').value = String(settings.days);
  $('wbHour').value = String(settings.hour);
  $('wbHeader').value = settings.header;
  $('wbBody').value = settings.body;
  drawPreview();
  showDue(due, settings);
}

['wbHeader', 'wbBody'].forEach((id) => {
  $(id).addEventListener('input', drawPreview);
  $(id).addEventListener('focus', () => { lastField = $(id); });
});

$('wbTokens').addEventListener('click', (e) => {
  const token = e.target.closest('button')?.dataset.t;
  if (!token) return;
  const field = lastField || $('wbBody');
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? field.value.length;
  field.value = field.value.slice(0, start) + token + field.value.slice(end);
  field.focus();
  field.setSelectionRange(start + token.length, start + token.length);
  drawPreview();
});

$('wbForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('wbMsg');
  try {
    const { settings, due, reminders } = await call('PUT', '/api/owner/winback', {
      enabled: $('wbOn').checked,
      days: $('wbDays').value,
      hour: $('wbHour').value,
      header: $('wbHeader').value,
      body: $('wbBody').value,
    });
    showDue(due, settings);
    drawReminders(reminders);
    out.className = 'msg good';
    out.textContent = settings.enabled
      ? `Relance activée : chaque jour vers ${settings.hour}h.`
      : 'Relance enregistrée, mais désactivée.';
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  }
});

$('wbRun').addEventListener('click', async () => {
  const out = $('wbMsg');
  out.className = 'msg';
  out.textContent = 'Envoi des relances…';
  try {
    const r = await call('POST', '/api/owner/winback/run');
    out.className = 'msg good';
    out.textContent = r.total === 0
      ? 'Personne à relancer pour le moment.'
      : `Relance envoyée sur ${r.sent} carte${r.sent > 1 ? 's' : ''} (${r.total} client${r.total > 1 ? 's' : ''} concerné${r.total > 1 ? 's' : ''}).`;
    loadWinback();
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  }
});

// ---------- search clients ----------
function filterPeople() {
  const q = $('search').value.trim().toLowerCase();
  let shown = 0;
  document.querySelectorAll('#people tr').forEach((tr) => {
    const match = !q || tr.querySelector('.name-cell').textContent.toLowerCase().includes(q);
    tr.hidden = !match;
    if (match) shown++;
  });
  $('noMatch').hidden = shown > 0 || !q;
}
$('search').addEventListener('input', filterPeople);

// ---------- caisse (till) ----------
let current = null;
let scanner = null;
let scanning = false;

function renderStamps(count, goal, newIndex) {
  const box = $('stamps');
  box.replaceChildren();
  for (let i = 0; i < goal; i++) {
    const slot = document.createElement('div');
    slot.className = 'slot';
    if (i < count) {
      slot.classList.add('on');
      if (i === newIndex) slot.classList.add('new');
      const ink = document.createElement('span');
      ink.className = 'ink';
      ink.textContent = 'ZK';
      ink.style.setProperty('--r', `${((i * 37) % 22) - 11}deg`);
      slot.append(ink);
    } else if (i === goal - 1) {
      slot.classList.add('gift');
      slot.textContent = 'offert';
    }
    box.append(slot);
  }
}

// ----- order at the till -----
let menu = [];
let activeCategory = null;
const cart = new Map(); // dish id → quantity
let visitDone = false;  // true right after a visit is validated
let doneTimer = null;

async function loadMenu() {
  try { menu = await call('GET', '/api/menu'); } catch { menu = []; }
  const cats = [...new Set(menu.map((d) => d.category))];
  if (!cats.includes(activeCategory)) activeCategory = cats[0] || null;
  drawMenu();
  drawTicket();
  if (!$('view-menu').hidden) { if (mbIndex >= menu.length) mbIndex = 0; drawBrowser(false); }
}

function drawMenu() {
  const cats = [...new Set(menu.map((d) => d.category))];
  $('noMenu').hidden = menu.length > 0;
  $('catTabs').hidden = cats.length < 2;
  $('catTabs').replaceChildren(...cats.map((c) => {
    const b = el('button', 'cat', c);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(c === activeCategory));
    b.addEventListener('click', () => { activeCategory = c; drawMenu(); });
    return b;
  }));
  $('dishGrid').replaceChildren(...menu.filter((d) => d.category === activeCategory).map((d) => {
    const b = el('button', 'dish');
    b.type = 'button';
    const qty = cart.get(d.id) || 0;
    if (qty) b.classList.add('in-cart');
    b.append(el('span', 'dish-name', d.name), el('span', 'dish-price', money(d.priceCents)));
    if (qty) b.append(el('span', 'dish-qty', `×${qty}`));
    b.addEventListener('click', () => {
      if (visitDone) clearCustomer(); // the previous customer is finished: new order, no card
      cart.set(d.id, (cart.get(d.id) || 0) + 1);
      drawMenu(); drawTicket();
    });
    return b;
  }));
}

function cartTotal() {
  let total = 0;
  cart.forEach((qty, id) => { total += (menu.find((d) => d.id === id)?.priceCents || 0) * qty; });
  return total;
}

function ticketLineItems() {
  return [...cart.entries()].map(([id, qty]) => {
    const d = menu.find((m) => m.id === id);
    const li = el('li');
    const minus = el('button', 'qty-btn', '−');
    minus.type = 'button';
    minus.setAttribute('aria-label', `Retirer un ${d.name}`);
    minus.addEventListener('click', () => {
      if (qty <= 1) cart.delete(id); else cart.set(id, qty - 1);
      drawMenu(); drawTicket();
      if (!$('view-menu').hidden) drawBrowser(false);
    });
    const plus = el('button', 'qty-btn', '+');
    plus.type = 'button';
    plus.setAttribute('aria-label', `Ajouter un ${d.name}`);
    plus.addEventListener('click', () => {
      cart.set(id, qty + 1);
      drawMenu(); drawTicket();
      if (!$('view-menu').hidden) drawBrowser(false);
    });
    li.append(minus, el('span', 'line-qty', String(qty)), plus, el('span', 'line-name', d.name), el('span', 'line-price', money(d.priceCents * qty)));
    return li;
  });
}

function drawTicket() {
  const lines = ticketLineItems();
  $('ticketLines').replaceChildren(...lines);
  $('ticketTotal').textContent = money(cartTotal());
  document.querySelector('.ticket').classList.toggle('empty', cart.size === 0);
  updateValidate();
  if (!$('view-menu').hidden) drawBrowserTicket();
}

function updateValidate() {
  if (!current) return;
  const total = money(cartTotal());
  const full = current.stamps >= current.goal;
  $('stampBtn').textContent = cart.size ? `Valider la visite · ${total}` : 'Ajouter un tampon';
  $('stampBtn').className = full && !cart.size ? 'btn quiet wide' : 'btn primary wide';
  $('redeemBtn').className = full ? 'btn reward wide' : 'btn quiet wide';
}

// Back to the waiting screen
function clearCustomer() {
  current = null;
  visitDone = false;
  clearTimeout(doneTimer);
  $('who').hidden = true;
  $('empty').hidden = false;
  $('emptyMsg').textContent = '';
  updateValidate();
}
$('clearCustomer').addEventListener('click', () => { clearCustomer(); say('', true); });

function clearCart() {
  cart.clear();
  drawMenu();
  drawTicket();
}

function showCustomer(newIndex) {
  const c = current;
  $('empty').hidden = true;
  $('who').hidden = false;
  $('name').textContent = c.firstName;
  $('since').textContent = c.rewards === 0
    ? 'Pas encore de plat offert'
    : c.rewards === 1 ? '1 plat déjà offert' : `${c.rewards} plats déjà offerts`;
  $('count').textContent = c.stamps;
  $('goal').textContent = c.goal;
  renderStamps(c.stamps, c.goal, newIndex);
  updateValidate();
  if (!$('view-menu').hidden) drawBrowserTicket();
}

function say(text, good) {
  const node = $('msg');
  node.textContent = text;
  node.className = 'msg ' + (good ? 'good' : 'bad');
}

async function loadCustomer(code) {
  $('emptyMsg').textContent = '';
  try {
    const data = await call('GET', '/api/customer/' + encodeURIComponent(code));
    current = { id: code, ...data };
    visitDone = false;
    clearTimeout(doneTimer);
    await loadMenu(); // always the owner's latest menu
    showCustomer();
    drawTicket();
    say('', true);
  } catch (err) {
    current = null;
    $('who').hidden = true;
    $('empty').hidden = false;
    $('emptyMsg').textContent = err.message;
  }
}

$('stampBtn').addEventListener('click', async () => {
  const items = [...cart.entries()].map(([id, qty]) => ({ id, qty }));

  if (!current) return;

  // With a card: order + stamp
  try {
    const data = await call('POST', '/api/stamp', { customerId: current.id, items });
    const before = current.stamps;
    current.stamps = data.stamps;
    showCustomer(data.stamped ? data.stamps - 1 : undefined);
    clearCart();
    const order = data.totalCents !== null ? `Commande de ${money(data.totalCents)} enregistrée. ` : '';
    if (data.stamped) {
      say(`${current.firstName} : ` + order + (data.stamps >= data.goal ? 'Carte complète, le prochain plat est offert.' : 'Tampon ajouté.'), true);
    } else {
      say(`${current.firstName} : ` + order + data.noStampReason, before < data.goal);
    }
    // This customer is done: the next dish starts a new order without a card
    visitDone = true;
    clearTimeout(doneTimer);
    doneTimer = setTimeout(clearCustomer, 10000);
  } catch (err) {
    say(err.message, false);
  }
});

$('redeemBtn').addEventListener('click', async () => {
  if (!current) return;
  try {
    await call('POST', '/api/redeem', { customerId: current.id });
    current.stamps = 0;
    current.rewards += 1;
    showCustomer();
    say('Plat offert. Une nouvelle carte commence.', true);
  } catch (err) {
    say(err.message, false);
  }
});

$('manualForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('code').value.trim();
  if (code) loadCustomer(code);
});

async function stopScan() {
  if (!scanner || !scanning) return;
  if (scanner && scanning) await scanner.stop().catch(() => {});
  scanning = false;
  $('idle').hidden = false;
  $('scanBtn').textContent = 'Ouvrir la caméra';
}

$('scanBtn').addEventListener('click', async () => {
  if (scanning) return stopScan();
  if (!scanner) scanner = new Html5Qrcode('reader');
  try {
    $('idle').hidden = true;
    await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: 220 }, async (text) => {
      await stopScan();
      if (!text.startsWith('c_')) {
        $('emptyMsg').textContent = "Ce QR code n'est pas une carte de fidélité.";
        return;
      }
      loadCustomer(text);
    });
    scanning = true;
    $('scanBtn').textContent = 'Fermer la caméra';
  } catch (err) {
    $('idle').hidden = false;
    $('emptyMsg').textContent = "La caméra n'a pas pu s'ouvrir. Vérifiez l'autorisation du navigateur.";
  }
});

pin.value = sessionStorage.getItem('pin') || '';
drawDots();
if (pin.value) tryLogin();

// ---------- "Menu du restaurant" browser (Caisse) ----------
// Each category gets its own plate colour, always in the same order
const PLATE_TONES = ['olive', 'sumac', 'sesame', 'mint', 'plum', 'slate'];
let mbIndex = 0;   // position of the selected dish in the full menu
let mbQty = 1;

const categoriesOf = () => [...new Set(menu.map((d) => d.category))];
const toneOf = (category) => PLATE_TONES[categoriesOf().indexOf(category) % PLATE_TONES.length];
const initialsOf = (name) => name.replace(/\(.*?\)/g, '').split(/[\s'’-]+/).filter((w) => w.length > 2 || /^[A-ZÀ-Ý]/.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || name[0];

function drawBrowser(animateGrid) {
  if (menu.length === 0) {
    $('mbGrid').replaceChildren(el('p', 'empty-line', 'Le menu est vide. Le gérant peut ajouter des plats dans « Menu ».'));
    $('mbDetail').hidden = true;
    return;
  }
  $('mbDetail').hidden = false;
  const dish = menu[mbIndex];
  const cats = categoriesOf();

  // category tabs, with a sliding underline
  const nav = $('mbCats');
  const indicator = $('mbIndicator');
  nav.replaceChildren(indicator, ...cats.map((c) => {
    const b = el('button', 'mb-cat-btn');
    b.type = 'button';
    b.append(el('span', '', c), el('small', '', String(menu.filter((d) => d.category === c).length)));
    b.setAttribute('aria-pressed', String(c === dish.category));
    b.addEventListener('click', () => { mbIndex = menu.findIndex((d) => d.category === c); mbQty = 1; drawBrowser(true); });
    return b;
  }));
  requestAnimationFrame(() => {
    const active = nav.querySelector('[aria-pressed="true"]');
    if (!active) return;
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.transform = `translateX(${active.offsetLeft}px)`;
  });

  // the dishes of this category, as plates
  const grid = $('mbGrid');
  const inCategory = menu.map((d, i) => ({ d, i })).filter(({ d }) => d.category === dish.category);
  grid.classList.toggle('enter', Boolean(animateGrid));
  grid.replaceChildren(...inCategory.map(({ d, i }, n) => {
    const card = el('button', 'plate-card');
    card.type = 'button';
    card.style.setProperty('--n', n);
    card.setAttribute('aria-pressed', String(i === mbIndex));
    const plate = el('span', `plate ${toneOf(d.category)}`);
    plate.append(el('span', '', initialsOf(d.name)));
    card.append(plate, el('span', 'plate-name', d.name), el('span', 'plate-price', money(d.priceCents)));
    if (d.popular) card.append(el('span', 'badge-pop', 'Populaire'));
    const qty = cart.get(d.id);
    if (qty) card.append(el('span', 'plate-qty', `×${qty}`));
    card.addEventListener('click', () => { if (mbIndex !== i) { mbIndex = i; mbQty = 1; drawBrowser(false); } });
    card.addEventListener('dblclick', () => addFromBrowser(d, 1));
    return card;
  }));
  if (animateGrid) requestAnimationFrame(() => grid.classList.remove('enter'));

  drawDetail(dish);
  drawBrowserTicket();
}

function drawDetail(dish) {
  const plate = $('mbPlate');
  plate.className = `plate big ${toneOf(dish.category)}`;
  $('mbInitials').textContent = initialsOf(dish.name);
  $('mbCat').textContent = dish.popular ? `${dish.category} · Populaire` : dish.category;
  $('mbName').textContent = dish.name;
  $('mbDesc').textContent = dish.description || '';
  $('mbDesc').hidden = !dish.description;
  $('mbPrice').textContent = money(dish.priceCents);
  $('mbQty').textContent = mbQty;
  $('mbAdd').textContent = `Ajouter · ${money(dish.priceCents * mbQty)}`;
  $('mbPos').textContent = `${mbIndex + 1} / ${menu.length}`;
  // replay the change animation
  for (const node of [plate, $('mbInfo')]) {
    node.classList.remove('swap');
    void node.offsetWidth;
    node.classList.add('swap');
  }
}

function drawBrowserTicket() {
  const count = [...cart.values()].reduce((a, b) => a + b, 0);
  $('mbSummary').textContent = count ? `${count} plat${count > 1 ? 's' : ''} · ${money(cartTotal())}` : 'Commande vide';
  $('mbLines').replaceChildren(...ticketLineItems());
  $('mbOrder').hidden = cart.size === 0;
  // A loyalty card was scanned at the Caisse: the visit is validated there
  $('mbWho').textContent = current ? `Carte de ${current.firstName}` : 'Client sans carte';
  $('mbForWrap').hidden = Boolean(current);
  $('mbSave').textContent = current ? 'Valider à la caisse' : (count ? `Enregistrer · ${money(cartTotal())}` : 'Enregistrer la commande');
}

$('mbTicket').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('mbMsg');
  if (current) { location.hash = 'caisse'; return; }
  const items = [...cart.entries()].map(([id, qty]) => ({ id, qty }));
  const label = $('mbFor').value.trim();
  if (!items.length) { out.className = 'msg mb-msg bad'; out.textContent = 'Choisissez au moins un plat.'; return; }
  if (!label) { out.className = 'msg mb-msg bad'; out.textContent = 'Indiquez pour qui est la commande : un prénom ou un numéro de table.'; $('mbFor').focus(); return; }
  try {
    const r = await call('POST', '/api/order', { items, label });
    clearCart();
    $('mbFor').value = '';
    drawBrowser(false);
    out.className = 'msg mb-msg good';
    out.textContent = `Commande de ${money(r.totalCents)} enregistrée pour ${r.label}.`;
  } catch (err) {
    out.className = 'msg mb-msg bad';
    out.textContent = err.message;
  }
});
$('mbFor').addEventListener('input', () => { $('mbMsg').textContent = ''; });

function move(step) {
  mbIndex = (mbIndex + step + menu.length) % menu.length; // past the last dish → next category
  mbQty = 1;
  drawBrowser(false);
}
$('mbPrev').addEventListener('click', () => move(-1));
$('mbNext').addEventListener('click', () => move(1));
$('mbMinus').addEventListener('click', () => { mbQty = Math.max(1, mbQty - 1); drawDetail(menu[mbIndex]); $('mbInfo').classList.remove('swap'); $('mbPlate').classList.remove('swap'); });
$('mbPlus').addEventListener('click', () => { mbQty = Math.min(20, mbQty + 1); drawDetail(menu[mbIndex]); $('mbInfo').classList.remove('swap'); $('mbPlate').classList.remove('swap'); });

function addFromBrowser(dish, qty) {
  if (visitDone) clearCustomer();
  cart.set(dish.id, (cart.get(dish.id) || 0) + qty);
  drawMenu();
  drawTicket();
  mbQty = 1;
  drawBrowser(false);
  const bar = $('mbTicket');
  bar.classList.remove('bump');
  void bar.offsetWidth;
  bar.classList.add('bump');
}
$('mbAdd').addEventListener('click', () => addFromBrowser(menu[mbIndex], mbQty));

// keyboard: ← → to change dish, Enter to add
document.addEventListener('keydown', (e) => {
  if ($('view-menu').hidden || $('app').hidden || e.target.closest('input, textarea')) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
  else if (e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); addFromBrowser(menu[mbIndex], mbQty); }
});

// swipe on the dish (tablets and phones)
let touchX = null;
$('mbDetail').addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
$('mbDetail').addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 50) move(dx < 0 ? 1 : -1);
  touchX = null;
});

// ---------- QR codes to print (owner) ----------
let links = null;

// Draws a QR code as an SVG (black squares on white), from the qrcode-generator library
function qrSvg(url) {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-2 -2 ${n + 4} ${n + 4}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `QR code vers ${url}`);
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('x', -2); bg.setAttribute('y', -2); bg.setAttribute('width', n + 4); bg.setAttribute('height', n + 4); bg.setAttribute('fill', '#fff');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#1f2418');
  svg.append(bg, path);
  return svg;
}

const qrType = () => document.querySelector('input[name="qrType"]:checked').value;
const qrUrlFor = (table) => (qrType() === 'join' ? links.joinUrl : links.menuUrl + (table ? `?table=${table}` : ''));

// One printed table card
function tableCard(table) {
  const card = el('article', 'table-card');
  const top = el('div', 'tc-top');
  const brand = el('div', 'brand');
  brand.append(el('span', 'mark', 'ZK'), document.createTextNode('Zaatar Kitchen'));
  top.append(brand);
  if (table) top.append(el('span', 'tc-table', `Table ${table}`));
  const join = qrType() === 'join';
  card.append(
    top,
    el('h3', 'tc-title', join ? 'Votre carte de fidélité' : 'La carte'),
    el('p', 'tc-sub', join ? 'Le 8e plat principal est offert.' : 'Les plats, les prix, les nouveautés.'),
  );
  const box = el('div', 'tc-qr');
  box.append(qrSvg(qrUrlFor(table)));
  card.append(box, el('p', 'tc-how', 'Scannez avec l\'appareil photo de votre téléphone.'));
  if (!join) card.append(el('p', 'tc-extra', 'Et recevez votre carte de fidélité : le 8e plat principal est offert.'));
  return card;
}

function drawQrPreview() {
  if (!links) return;
  const tables = Number($('qrTables').value);
  $('qrPreview').replaceChildren(tableCard(tables ? 1 : 0));
  $('qrUrl').textContent = `Adresse du QR code : ${qrUrlFor(tables ? 1 : 0)}`;
}

async function loadQr() {
  links = await call('GET', '/api/owner/links');
  $('qrWarning').hidden = !links.local;
  drawQrPreview();
}
document.querySelectorAll('input[name="qrType"]').forEach((r) => r.addEventListener('change', drawQrPreview));
$('qrTables').addEventListener('change', drawQrPreview);

$('qrPrint').addEventListener('click', () => {
  const tables = Number($('qrTables').value);
  const cards = tables ? Array.from({ length: tables }, (_, i) => tableCard(i + 1)) : [tableCard(0)];
  $('printSheet').replaceChildren(...cards);
  window.print();
});

// A big PNG of the QR code alone (for a poster, the window, Instagram…)
$('qrDownload').addEventListener('click', () => {
  const url = qrUrlFor(0);
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();
  const scale = Math.floor(1200 / (n + 8));
  const size = (n + 8) * scale;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#1f2418';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + 4) * scale, (r + 4) * scale, scale, scale);
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = qrType() === 'join' ? 'qr-carte-fidelite.png' : 'qr-menu.png';
  a.click();
});

// ---------- generic bar chart (Ventes) ----------
function drawBars(chartEl, points, labelEvery) {
  const tip = chartEl.parentElement.querySelector('.tip');
  const max = Math.max(1, ...points.map((p) => p.value));
  chartEl.style.gridTemplateColumns = `repeat(${points.length}, minmax(0, 1fr))`;
  chartEl.replaceChildren(...points.map((p, i) => {
    const col = el('div', 'col');
    const track = el('div', 'track');
    const bar = el('div', 'vbar' + (p.value === 0 ? ' zero' : ''));
    bar.style.height = p.value === 0 ? '2px' : `${(p.value / max) * 100}%`;
    track.append(bar);
    const label = el('span', 'day');
    if ((points.length - 1 - i) % labelEvery === 0) label.append(el('span', '', p.label));
    col.append(track, label);
    col.addEventListener('mouseenter', () => {
      tip.textContent = p.tip;
      tip.hidden = false;
      const box = col.getBoundingClientRect();
      const host = chartEl.parentElement.getBoundingClientRect();
      tip.style.left = `${Math.min(Math.max(box.left - host.left + box.width / 2, 70), host.width - 70)}px`;
      tip.style.top = `${track.getBoundingClientRect().top - host.top + track.offsetHeight - bar.offsetHeight - 8}px`;
      col.classList.add('hover');
    });
    col.addEventListener('mouseleave', () => { tip.hidden = true; col.classList.remove('hover'); });
    return col;
  }));
}

function drawBarList(listEl, rows, emptyText) {
  if (rows.length === 0) {
    listEl.replaceChildren(el('li', 'empty-line', emptyText));
    return;
  }
  const max = Math.max(...rows.map((r) => r.value));
  listEl.replaceChildren(...rows.map((r) => {
    const li = el('li');
    const fill = el('span', 'barlist-fill');
    fill.style.width = `${(r.value / max) * 100}%`;
    const track = el('span', 'barlist-track');
    track.append(fill);
    li.append(el('span', 'barlist-name', r.name), el('span', 'barlist-value', r.text), track);
    return li;
  }));
}

// ---------- Ventes ----------
let salesDays = 30;
document.querySelectorAll('#period button').forEach((b) => {
  b.addEventListener('click', () => {
    salesDays = Number(b.dataset.days);
    document.querySelectorAll('#period button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    loadSales();
  });
});

async function loadSales() {
  const d = await call('GET', `/api/owner/sales?days=${salesDays}`);
  const t = d.totals;

  $('sRevenue').textContent = money(t.revenue, 0);
  $('sOrders').textContent = t.orders;
  $('sTicket').textContent = t.orders ? money(t.revenue / t.orders) : '–';
  $('sMembers').textContent = t.revenue ? `${Math.round((d.members.revenue / t.revenue) * 100)} %` : '–';

  // revenue over time
  const weekly = d.grouping === 'week';
  $('salesChartTitle').textContent = weekly ? 'Chiffre d\'affaires par semaine' : 'Chiffre d\'affaires par jour';
  $('salesChartSub').textContent = `Les ${salesDays} derniers jours`;
  const fmtWeek = (iso) => 'sem. ' + new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  drawBars($('salesChart'), d.series.map((p) => ({
    value: p.revenue,
    label: weekly ? fmtWeek(p.day) : fmtDay(p.day),
    tip: `${weekly ? fmtWeek(p.day) : fmtDay(p.day)} : ${money(p.revenue, 0)} · ${p.orders} commande${p.orders > 1 ? 's' : ''}`,
  })), weekly ? 3 : salesDays === 7 ? 1 : 5);
  $('salesChart').setAttribute('aria-label', `Chiffre d'affaires sur ${salesDays} jours : ${money(t.revenue, 0)} au total.`);

  // busiest hours, from the earliest to the latest hour with orders (at least 11h–23h)
  const hours = Object.fromEntries(d.byHour.map((h) => [h.hour, h]));
  const first = Math.min(11, ...d.byHour.map((h) => h.hour));
  const last = Math.max(23, ...d.byHour.map((h) => h.hour));
  const hourPoints = [];
  for (let h = first; h <= last; h++) {
    const r = hours[h];
    hourPoints.push({ value: r?.revenue || 0, label: `${h}h`, tip: `${h}h–${h + 1}h : ${money(r?.revenue || 0, 0)} · ${r?.orders || 0} commande${(r?.orders || 0) > 1 ? 's' : ''}` });
  }
  drawBars($('hourChart'), hourPoints, 2);
  $('hourChart').setAttribute('aria-label', 'Chiffre d\'affaires par heure de la journée.');

  // who makes the revenue: returning card holders, first visits with a card, no card
  const ret = d.returning.revenue;
  const firstVisits = Math.max(0, d.members.revenue - ret);
  const noCard = Math.max(0, t.revenue - d.members.revenue);
  const pct = (v) => (t.revenue ? Math.round((v / t.revenue) * 100) : 0);
  const seg = (cls, v) => { const x = el('span', `seg ${cls}`); x.style.flexGrow = String(v); return x; };
  $('split').replaceChildren(...(t.revenue
    ? [seg('returning', ret), seg('fresh', firstVisits), seg('nocard', noCard)].filter((x) => Number(x.style.flexGrow) > 0)
    : [el('span', 'seg none')]));
  const legendItem = (cls, name, v) => {
    const li = el('li');
    li.append(el('span', `swatch ${cls}`), el('span', '', name), el('strong', '', `${money(v, 0)} · ${pct(v)} %`));
    return li;
  };
  $('splitLegend').replaceChildren(
    legendItem('returning', 'Clients fidèles revenus', ret),
    legendItem('fresh', 'Première visite avec carte', firstVisits),
    legendItem('nocard', 'Sans carte', noCard),
  );
  const noCardOrders = t.orders - d.members.orders;
  const avgWith = d.members.orders ? money(d.members.revenue / d.members.orders) : null;
  const avgWithout = noCardOrders ? money(noCard / noCardOrders) : null;
  $('ticketCompare').textContent = avgWith && avgWithout
    ? `Ticket moyen : ${avgWith} avec carte, ${avgWithout} sans carte.`
    : 'Part du chiffre d\'affaires';

  drawBarList($('categories'), d.categories.map((c) => ({ name: c.category, value: c.revenue, text: money(c.revenue, 0) })), 'Aucune vente sur cette période.');
  drawBarList($('topDishes'), d.topDishes.map((x) => ({ name: x.name, value: x.revenue, text: `${money(x.revenue, 0)} · ×${x.qty}` })), 'Aucun plat vendu sur cette période.');

  $('recentOrders').replaceChildren(...(d.recentOrders.length ? d.recentOrders.map((o) => {
    const tr = el('tr');
    const who = el('td');
    if (o.firstName) {
      who.append(el('span', '', o.firstName), el('span', 'tag-card', 'carte'));
    } else {
      who.append(el('span', '', o.label || 'Sans nom'));
    }
    tr.append(el('td', 'when', fmtWhen(o.at)), who, el('td', 'dishes', o.dishes || ''), el('td', '', money(o.totalCents)));
    return tr;
  }) : [(() => { const tr = el('tr'); const td = el('td', 'empty-line', 'Aucune commande sur cette période.'); td.colSpan = 4; tr.append(td); return tr; })()]));

  $('topCustomers').replaceChildren(...(d.topCustomers.length ? d.topCustomers.map((c) => {
    const tr = el('tr');
    tr.append(el('td', '', c.firstName), el('td', '', String(c.orders)), el('td', '', money(c.spent)), el('td', '', money(c.spent / c.orders)));
    return tr;
  }) : [(() => { const tr = el('tr'); const td = el('td', 'empty-line', 'Aucune commande sur cette période.'); td.colSpan = 4; tr.append(td); return tr; })()]));
}

// ---------- Menu (owner) ----------
let editingDish = null;

function resetDishForm() {
  editingDish = null;
  $('dishFormTitle').textContent = 'Ajouter un plat';
  $('dSubmit').textContent = 'Ajouter au menu';
  $('dCancel').hidden = true;
  $('dName').value = '';
  $('dPrice').value = '';
  $('dDesc').value = '';
}
$('dCancel').addEventListener('click', resetDishForm);

async function saveDish(dish, body) {
  if (dish) await call('PUT', `/api/owner/menu/${dish.id}`, body);
  else await call('POST', '/api/owner/menu', body);
  await loadMenuAdmin();
  loadMenu();
}

$('dishForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('dMsg');
  const body = { name: $('dName').value, category: $('dCategory').value, price: $('dPrice').value, description: $('dDesc').value, active: editingDish ? editingDish.active === 1 : true };
  try {
    const wasEditing = Boolean(editingDish);
    await saveDish(editingDish, body);
    out.className = 'msg good';
    out.textContent = wasEditing ? 'Plat modifié.' : 'Plat ajouté au menu.';
    resetDishForm();
    $('dName').focus();
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  }
});

async function loadMenuAdmin() {
  const items = await call('GET', '/api/owner/menu');
  const cats = [...new Set(items.map((d) => d.category))];
  $('categoryList').replaceChildren(...cats.map((c) => new Option(c)));
  if (items.length === 0) {
    $('menuList').replaceChildren(el('p', 'empty-line', 'Votre menu est vide. Ajoutez votre premier plat.'));
    return;
  }
  $('menuList').replaceChildren(...cats.flatMap((cat) => {
    const h = el('h3', 'pane-h3', cat);
    const ul = el('ul', 'menu-rows');
    items.filter((d) => d.category === cat).forEach((d) => {
      const li = el('li', d.active === 1 ? '' : 'off');
      const toggle = el('label', 'switch small');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = d.active === 1;
      box.setAttribute('aria-label', `${d.name} disponible`);
      box.addEventListener('change', () => saveDish(d, { name: d.name, category: d.category, price: d.priceCents / 100, description: d.description, active: box.checked }));
      toggle.append(box);
      const edit = el('button', 'link-btn', 'Modifier');
      edit.type = 'button';
      edit.addEventListener('click', () => {
        editingDish = d;
        $('dishFormTitle').textContent = 'Modifier le plat';
        $('dSubmit').textContent = 'Enregistrer';
        $('dCancel').hidden = false;
        $('dName').value = d.name;
        $('dCategory').value = d.category;
        $('dPrice').value = String(d.priceCents / 100).replace('.', ',');
        $('dDesc').value = d.description || '';
        $('dName').focus();
      });
      const del = el('button', 'link-btn', 'Retirer');
      del.type = 'button';
      del.addEventListener('click', () => confirmTwice(del, 'Retirer', async () => {
        await call('DELETE', `/api/owner/menu/${d.id}`);
        if (editingDish?.id === d.id) resetDishForm();
        await loadMenuAdmin();
        loadMenu();
      }));
      li.append(el('span', 'menu-name', d.name), el('span', 'menu-price', money(d.priceCents)), toggle, edit, del);
      ul.append(li);
    });
    return [h, ul];
  }));
}

// Keep the till's menu up to date when the owner changes it from another device
setInterval(() => {
  if (role && !$('view-caisse').hidden && cart.size === 0) loadMenu();
}, 60 * 1000);

// ---------- start ----------
pin.value = sessionStorage.getItem('pin') || '';
drawDots();
if (pin.value) tryLogin();
