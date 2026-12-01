const $ = (id) => document.getElementById(id);
const pin = $('pin');
const MAX_PIN = 8;

// ---------- server calls ----------
// After login the server gives a session token; the PIN itself is never kept.
let token = sessionStorage.getItem('token') || '';
let me = null;
let addTarget = null; // { id, name } of an open order being completed from the Menu // the person logged in: { name, isOwner, perms }

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && me) lock('Session terminée. Entrez votre code PIN.');
  if (!res.ok) throw new Error(data.error || 'Erreur du serveur');
  return data;
}

// ---------- lock screen ----------
function drawDots() {
  $('dots').replaceChildren(...[...pin.value].map(() => document.createElement('span')));
}

function lock(message) {
  if (token) fetch('/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  token = '';
  me = null;
  sessionStorage.removeItem('token');
  stopScan();
  if (typeof clearCustomer === 'function') { clearCart(); clearCustomer(); }
  pin.value = '';
  drawDots();
  $('app').hidden = true;
  $('lock').hidden = false;
  $('lockMsg').textContent = message || '';
}

function enter(member) {
  me = member;
  applyAccess();
  $('lock').hidden = true;
  $('app').hidden = false;
  showView();
  if (can('caisse') || can('reglages')) loadMenu();
  if (can('pilotage') || can('marketing')) loadStats();
  if (can('marketing')) loadWinback();
  refreshOrdersBadge();
}

async function tryLogin() {
  if (!pin.value) return;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: pin.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erreur du serveur');
    token = data.token;
    sessionStorage.setItem('token', token);
    pin.value = '';
    drawDots();
    enter(data.member);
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

// ---------- sections: each person only sees what the owner gave them ----------
const VIEWS = ['caisse', 'commandes', 'menu', 'apercu', 'ventes', 'clients', 'offres', 'relances', 'plats', 'ticket', 'qr', 'equipe'];
const VIEW_PERM = {
  caisse: ['caisse'], commandes: ['commandes'], menu: ['caisse', 'reglages'],
  apercu: ['pilotage'], ventes: ['pilotage'], clients: ['pilotage'],
  offres: ['marketing'], relances: ['marketing'],
  plats: ['reglages'], ticket: ['reglages'], qr: ['reglages'],
  equipe: ['equipe'],
};
const can = (perm) => !!me && (me.isOwner || me.perms.includes(perm));
const canView = (view) => VIEW_PERM[view].some(can);

function applyAccess() {
  const nav = document.querySelector('.side-nav');
  // remember once which links go under "Plus" on phones
  nav.querySelectorAll('a').forEach((a) => {
    if (a.dataset.moreOriginal === undefined) a.dataset.moreOriginal = a.hasAttribute('data-more') ? '1' : '0';
    a.hidden = !canView(a.dataset.view);
  });
  // a group title only shows if something under it is visible
  nav.querySelectorAll('.nav-group').forEach((g) => { g.hidden = !linksOf(g).some((x) => !x.hidden); });
  foldNav();
  const visible = [...nav.querySelectorAll('a')].filter((a) => !a.hidden);
  // few sections: they all fit in the phone's bottom bar, no "Plus" needed
  const compact = visible.length <= 4;
  visible.forEach((a) => a.toggleAttribute('data-more', !compact && a.dataset.moreOriginal === '1'));
  $('moreBtn').hidden = compact;
  document.querySelector('.shell').classList.toggle('staff-only', compact);
  $('roleLabel').textContent = me.isOwner && me.name !== 'Gérant' ? `${me.name} · gérant` : me.name;
}

function showView() {
  if (!me) return;
  let name = location.hash.slice(1);
  const first = VIEWS.find((v) => canView(v) && v !== 'menu') || 'menu';
  const home = me.isOwner || can('pilotage') ? 'apercu' : first;
  if (!VIEWS.includes(name) || !canView(name)) name = home;
  if (name !== 'caisse') stopScan();
  closeMore();
  VIEWS.forEach((v) => { $(`view-${v}`).hidden = v !== name; });
  if (name === 'ventes') loadSales();
  if (name === 'plats') loadMenuAdmin();
  if (name === 'qr') loadQr();
  if (name === 'ticket') loadTicketSettings();
  if (name === 'commandes') loadOrders();
  if (name === 'equipe') loadTeam();
  if (name === 'menu') { if (mbIndex >= menu.length) mbIndex = 0; mbQty = 1; drawBrowser(true); }
  document.querySelectorAll('.side-nav a').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', showView);

// ---------- foldable sidebar groups ----------
// A folded group shows a row of its icons, so every section stays in sight.
const linksOf = (group) => {
  const out = [];
  let n = group.nextElementSibling;
  while (n && n.tagName === 'A') { out.push(n); n = n.nextElementSibling; }
  return out;
};
let openGroups = null;
try { openGroups = new Set(JSON.parse(localStorage.getItem('openGroups'))); } catch { openGroups = null; }

function foldNav() {
  const current = location.hash.slice(1);
  document.querySelectorAll('.side-nav .nav-group').forEach((g, i) => {
    const links = linksOf(g).filter((a) => !a.hidden);
    const key = g.querySelector('.ng-label').textContent;
    const holdsCurrent = links.some((a) => a.dataset.view === current);
    // first visit: only the first group is open (plus the one of the current page)
    const open = holdsCurrent || (openGroups ? openGroups.has(key) : i === 0);
    g.setAttribute('aria-expanded', String(open));
    links.forEach((a) => a.classList.toggle('folded', !open));
    const mini = g.querySelector('.ng-mini');
    mini.replaceChildren(...links.map((a) => {
      const icon = a.querySelector('svg').cloneNode(true);
      const wrap = el('span', 'ng-icon');
      wrap.append(icon);
      if (a.querySelector('.nav-badge:not([hidden])')) wrap.classList.add('has-badge');
      return wrap;
    }));
  });
}

document.querySelectorAll('.side-nav .nav-group').forEach((g) => g.addEventListener('click', () => {
  const key = g.querySelector('.ng-label').textContent;
  if (!openGroups) {
    openGroups = new Set([...document.querySelectorAll('.side-nav .nav-group[aria-expanded="true"]')].map((x) => x.querySelector('.ng-label').textContent));
  }
  if (g.getAttribute('aria-expanded') === 'true') openGroups.delete(key); else openGroups.add(key);
  try { localStorage.setItem('openGroups', JSON.stringify([...openGroups])); } catch { /* private mode */ }
  const holdsCurrent = linksOf(g).some((a) => a.dataset.view === location.hash.slice(1));
  if (holdsCurrent && !openGroups.has(key)) {
    // the current page's group can still be folded by hand
    g.setAttribute('aria-expanded', 'false');
    linksOf(g).forEach((a) => a.classList.add('folded'));
    return;
  }
  foldNav();
}));
window.addEventListener('hashchange', foldNav);
// After a logout, requests still on their way fail quietly
window.addEventListener('unhandledrejection', (e) => { if (!me) e.preventDefault(); });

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
  drawApercu(data);
  drawValue(data.value);

  $('feed').replaceChildren(...(data.recent.length ? data.recent.map((r) => {
    const li = el('li');
    li.append(
      el('span', 'dot ' + (r.type === 'reward' ? 'gift' : 'stamp')),
      feedText(r),
      el('span', 'feed-time', timeAgo(r.at)),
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
      el('small', '', `Envoyée ${who} le ${fmtWhen(m.at)}${m.byName ? ` par ${m.byName}` : ''} · ${m.sent} carte${m.sent > 1 ? 's' : ''} · ${until}`),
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

// "Léa a reçu un tampon", with who gave it underneath
function feedText(r) {
  const box = el('span', 'feed-text', r.type === 'reward' ? `${r.firstName} a reçu son plat offert` : `${r.firstName} a reçu un tampon`);
  if (r.byName) box.append(el('small', 'feed-by', `par ${r.byName}`));
  return box;
}

// ---------- Aperçu: live, light, focused on what to do ----------
let apercuData = null;
let chartMetric = 'visits';
let lastLoaded = 0;
let firstDraw = true;

// "il y a 5 min", "hier, 14:02", "12 nov., 19:40"
function timeAgo(t) {
  const d = toDate(t);
  const min = Math.round((Date.now() - d) / 60000);
  if (min < 1) return 'à l\'instant';
  if (min < 60) return `il y a ${min} min`;
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  const hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `aujourd'hui, ${hm}`;
  if (d.toDateString() === yesterday.toDateString()) return `hier, ${hm}`;
  return fmtWhen(t);
}

// Numbers count up once when the page opens
function countUp(node, target, format) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!firstDraw || reduce || !target) { node.textContent = format(target); return; }
  const start = performance.now();
  const tick = (now) => {
    const p = Math.min(1, (now - start) / 700);
    node.textContent = format(target * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function delta(node, w) {
  node.className = 'kpi-delta';
  if (!w.before && !w.now) { node.textContent = 'cette semaine'; node.classList.add('neutral'); return; }
  if (!w.before) { node.textContent = 'nouveau cette semaine'; node.classList.add('up'); return; }
  const pct = Math.round(((w.now - w.before) / w.before) * 100);
  node.textContent = `${pct > 0 ? '↑' : pct < 0 ? '↓' : '→'} ${Math.abs(pct)} % vs semaine dernière`;
  node.classList.add(pct > 0 ? 'up' : pct < 0 ? 'down' : 'neutral');
}

function drawApercu(data) {
  apercuData = data;
  const k = data.kpi;
  countUp($('kVisits'), k.visits.now, (n) => Math.round(n));
  countUp($('kNew'), k.newCustomers.now, (n) => Math.round(n));
  countUp($('kMoney'), k.memberCents.now, (n) => money(n, 0));
  countUp($('kRate'), k.returnRate || 0, (n) => (k.returnRate === null ? '–' : `${Math.round(n)} %`));
  delta($('kVisitsD'), k.visits);
  delta($('kNewD'), k.newCustomers);
  delta($('kMoneyD'), k.memberCents);

  drawApercuChart();
  drawTodo(data.todo);

  $('today').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
    .replace(/^./, (c) => c.toUpperCase());
  lastLoaded = Date.now();
  showUpdated();
  firstDraw = false;
}

function drawApercuChart() {
  if (!apercuData) return;
  const revenue = chartMetric === 'revenue';
  $('chartSub').textContent = revenue ? 'Chiffre d\'affaires par jour, avec et sans carte' : 'Visites de clients fidèles par jour';
  drawBars($('chart'), apercuData.daily.map((d) => ({
    value: revenue ? d.revenueCents : d.visits,
    label: fmtDay(d.day),
    tip: revenue ? `${fmtDay(d.day)} : ${money(d.revenueCents, 0)}` : `${fmtDay(d.day)} : ${d.visits} visite${d.visits > 1 ? 's' : ''}`,
  })), 2);
}
document.querySelectorAll('#chartMetric button').forEach((b) => b.addEventListener('click', () => {
  chartMetric = b.dataset.metric;
  document.querySelectorAll('#chartMetric button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  drawApercuChart();
}));

// What needs the owner's attention, each with a link to the right place
function drawTodo(t) {
  const items = [];
  // only suggest things this person is allowed to do
  const add = (tone, title, text, href, action) => { if (canView(href.slice(1))) items.push({ tone, title, text, href, action }); };
  (t.moneyHeld || []).forEach((h) => {
    const hours = (Date.now() - toDate(h.since)) / 3600000;
    if (hours >= 1) add('alert', `${h.name} a ${money(h.cents)} à remettre`, `Encaissés depuis ${timeAgo(h.since).replace(/^il y a /, '')} et pas encore reçus à la caisse.`, '#commandes', 'Voir');
  });
  if (t.dishes === 0) add('alert', 'Votre menu est vide', 'Ajoutez vos plats pour que la caisse puisse saisir les commandes.', '#plats', 'Ajouter des plats');
  if (t.fullCards > 0) add('gift', `${t.fullCards} carte${t.fullCards > 1 ? 's' : ''} pleine${t.fullCards > 1 ? 's' : ''}`, 'Un plat offert les attend à leur prochaine visite.', '#clients', 'Voir les clients');
  if (t.toRemind > 0) add('alert', `${t.toRemind} client${t.toRemind > 1 ? 's' : ''} à relancer`, t.remindersOn ? 'Ils recevront la relance automatique à la prochaine heure d\'envoi.' : 'La relance automatique est désactivée.', '#relances', t.remindersOn ? 'Voir les relances' : 'Activer la relance');
  if (t.offersThisWeek === 0) add('idea', 'Aucune offre cette semaine', 'Une offre midi ou un plat du jour fait revenir les clients.', '#offres', 'Envoyer une offre');
  if (!t.remindersOn && t.toRemind === 0) add('idea', 'Relance automatique désactivée', 'Rappelez-vous aux clients qui ne sont pas revenus depuis un moment.', '#relances', 'Activer');

  if (items.length === 0) {
    $('todo').replaceChildren(el('li', 'todo-done', 'Tout est en ordre. Rien à faire pour le moment.'));
    return;
  }
  $('todo').replaceChildren(...items.map((i) => {
    const li = el('li', `todo-item ${i.tone}`);
    const text = el('div', 'todo-text');
    text.append(el('strong', '', i.title), el('span', '', i.text));
    const link = el('a', 'todo-link', i.action);
    link.href = i.href;
    li.append(el('span', 'todo-dot'), text, link);
    return li;
  }));
}

function showUpdated() {
  if (!lastLoaded) return;
  const min = Math.floor((Date.now() - lastLoaded) / 60000);
  $('updated').textContent = min < 1 ? 'À jour' : `Mis à jour il y a ${min} min`;
}

// Refresh by itself every 30 seconds while the owner looks at Aperçu
setInterval(() => {
  if (can('pilotage') && !$('view-apercu').hidden && document.visibilityState === 'visible') loadStats().catch(() => {});
  showUpdated();
}, 30000);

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
  $('usualBtn').hidden = true;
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
    addTarget = null;
    visitDone = false;
    clearTimeout(doneTimer);
    await loadMenu(); // always the owner's latest menu
    showCustomer();
    drawTicket();
    drawUsual();
    say('', true);
    // on a phone the order is below the camera: go straight to it
    if (window.matchMedia('(max-width: 760px)').matches) $('who').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    if (data.orderId && !can('commandes')) $('msg').append(' Envoyée à la caisse.');
    if (data.orderId) offerTicket($('msg'), data.orderId, data.receiptSent);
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
  $('mbTicket').classList.toggle('adding', Boolean(addTarget));
  $('mbCancelAdd').hidden = !addTarget;
  if (addTarget) {
    $('mbWho').textContent = `Ajout à la commande · ${addTarget.name}`;
    $('mbForWrap').hidden = true;
    $('mbSave').textContent = count ? `Ajouter · ${money(cartTotal())}` : 'Choisissez les plats à ajouter';
    return;
  }
  $('mbWho').textContent = current ? `Carte de ${current.firstName}` : 'Client sans carte';
  $('mbForWrap').hidden = Boolean(current);
  $('mbSave').textContent = current ? 'Valider à la caisse' : (count ? `Enregistrer · ${money(cartTotal())}` : 'Enregistrer la commande');
}

$('mbTicket').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('mbMsg');
  const items = [...cart.entries()].map(([id, qty]) => ({ id, qty }));
  if (addTarget) return addToOrder(items, out);
  if (current) { location.hash = 'caisse'; return; }
  const label = $('mbFor').value.trim();
  if (!items.length) { out.className = 'msg mb-msg bad'; out.textContent = 'Choisissez au moins un plat.'; return; }
  if (!label) { out.className = 'msg mb-msg bad'; out.textContent = 'Indiquez pour qui est la commande : un prénom ou un numéro de table.'; $('mbFor').focus(); return; }
  try {
    const r = await call('POST', '/api/order', { items, label });
    clearCart();
    $('mbFor').value = '';
    drawBrowser(false);
    out.className = 'msg mb-msg good';
    out.textContent = `Commande de ${money(r.totalCents)} enregistrée pour ${r.label}.${can('commandes') ? '' : ' Envoyée à la caisse.'}`;
    offerTicket(out, r.orderId);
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
  $('receiptPrint').replaceChildren();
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
    const when = el('td', 'when', fmtWhen(o.at));
    if (o.byName) when.append(el('small', 'by', `par ${o.byName}`));
    const total = el('td', 'total-cell', money(o.totalCents));
    if (can('tickets')) {
      const b = el('button', 'link-btn', 'Ticket');
      b.type = 'button';
      b.addEventListener('click', () => openReceipt(o.id));
      total.append(b);
    }
    tr.append(when, who, el('td', 'dishes', o.dishes || ''), total);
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
  $('dVat').value = '10';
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
  const body = { name: $('dName').value, category: $('dCategory').value, price: $('dPrice').value, description: $('dDesc').value, vatRate: Number($('dVat').value), active: editingDish ? editingDish.active === 1 : true };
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
        $('dVat').value = String(d.vatRate ?? 10);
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
  if (me && !$('view-caisse').hidden && cart.size === 0) loadMenu();
}, 60 * 1000);

// ---------- start ----------
drawDots();
// Still logged in on this device (same tab)? Continue without asking the PIN again.
if (token) {
  call('GET', '/api/me').then((r) => enter(r.member)).catch(() => lock());
}

// ---------- Équipe (owner only): one PIN per person, chosen access ----------
let teamData = null;
let editingMember = null;

async function loadTeam() {
  teamData = await call('GET', '/api/team');
  drawPermBoxes(editingMember ? editingMember.perms : []);
  drawTeam();
}

function initials(name) {
  return name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
}

function drawTeam() {
  const perms = teamData.perms;
  $('teamList').replaceChildren(...teamData.team.map((m) => {
    const li = el('li', 'member' + (editingMember?.id === m.id ? ' editing' : ''));
    const avatar = el('span', 'avatar', initials(m.name));
    const info = el('div', 'member-info');
    const name = el('strong', '', m.name);
    if (m.id === teamData.me) name.append(el('span', 'you', 'vous'));
    const chips = el('div', 'chips');
    if (m.isOwner) chips.append(el('span', 'chip owner', 'Gérant : accès à tout'));
    else m.perms.forEach((p) => chips.append(el('span', 'chip', perms[p])));
    info.append(name, chips, el('small', '', m.lastLoginAt ? `Dernière connexion ${timeAgo(m.lastLoginAt)}` : 'Jamais connecté'));

    const actions = el('div', 'row-actions');
    const edit = el('button', 'link-btn', 'Modifier');
    edit.type = 'button';
    edit.addEventListener('click', () => startEditMember(m));
    actions.append(edit);
    if (!m.isOwner) {
      const remove = el('button', 'link-btn', 'Retirer');
      remove.type = 'button';
      remove.addEventListener('click', () => askRemove(m, remove));
      actions.append(remove);
    }
    li.append(avatar, info, actions);
    return li;
  }));
}

function drawPermBoxes(selected) {
  $('mPerms').replaceChildren(...Object.entries(teamData.perms).map(([key, label]) => {
    const row = el('label', 'perm');
    const box = el('input');
    box.type = 'checkbox';
    box.value = key;
    box.checked = selected.includes(key);
    box.addEventListener('change', markPreset);
    row.append(box, el('span', '', label));
    return row;
  }));
  markPreset();
}

const chosenPerms = () => [...$('mPerms').querySelectorAll('input:checked')].map((b) => b.value);

// highlight the preset that matches the ticked boxes
function markPreset() {
  const now = chosenPerms().sort().join(',');
  $('mPresets').querySelectorAll('button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.preset.split(',').sort().join(',') === now));
  });
}
$('mPresets').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const list = b.dataset.preset.split(',');
  $('mPerms').querySelectorAll('input').forEach((box) => { box.checked = list.includes(box.value); });
  markPreset();
});

// a random PIN that is not too easy
$('mGen').addEventListener('click', () => {
  let p;
  do {
    p = String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
  } while (/^(\d)\1+$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p));
  $('mPin').value = p;
});

function startEditMember(m) {
  editingMember = m;
  $('memberTitle').textContent = `Modifier ${m.name}`;
  $('mName').value = m.name;
  $('mAccess').hidden = m.isOwner;
  drawPermBoxes(m.perms);
  $('mPin').value = '';
  $('mPinLabel').textContent = 'Nouveau code PIN (laisser vide pour garder l\'actuel)';
  $('mSave').textContent = 'Enregistrer';
  $('mCancel').hidden = false;
  $('memberMsg').textContent = '';
  drawTeam();
  $('mName').focus();
}

function resetMemberForm() {
  editingMember = null;
  $('memberTitle').textContent = 'Ajouter une personne';
  $('memberForm').reset();
  $('mAccess').hidden = false;
  drawPermBoxes([]);
  $('mPinLabel').textContent = 'Code PIN (4 à 6 chiffres)';
  $('mSave').textContent = 'Ajouter';
  $('mCancel').hidden = true;
  drawTeam();
}
$('mCancel').addEventListener('click', () => { resetMemberForm(); $('memberMsg').textContent = ''; });

$('memberForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('memberMsg');
  msg.className = 'msg';
  const body = { name: $('mName').value.trim(), perms: chosenPerms(), pin: $('mPin').value.trim() };
  try {
    if (editingMember) {
      if (!body.pin) delete body.pin;
      await call('PUT', `/api/team/${editingMember.id}`, body);
      msg.textContent = body.pin ? `${body.name} : nouveau code enregistré. Donnez-le-lui en main propre.` : `${body.name} : modifications enregistrées.`;
    } else {
      await call('POST', '/api/team', body);
      msg.textContent = `${body.name} peut se connecter avec le code ${body.pin}. Donnez-le-lui en main propre.`;
    }
    msg.classList.add('good');
    resetMemberForm();
    await loadTeam();
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add('bad');
  }
});

function askRemove(m, button) {
  if (button.dataset.armed) return removeMember(m);
  button.dataset.armed = '1';
  button.textContent = `Confirmer : retirer ${m.name}`;
  button.classList.add('danger');
  setTimeout(() => {
    delete button.dataset.armed;
    button.textContent = 'Retirer';
    button.classList.remove('danger');
  }, 4000);
}

async function removeMember(m) {
  try {
    await call('DELETE', `/api/team/${m.id}`);
    if (editingMember?.id === m.id) resetMemberForm();
    $('memberMsg').className = 'msg good';
    $('memberMsg').textContent = `${m.name} n'a plus accès. Son code ne fonctionne plus.`;
    await loadTeam();
  } catch (err) {
    $('memberMsg').className = 'msg bad';
    $('memberMsg').textContent = err.message;
  }
}


// ---------- Tickets: print, send to the loyalty card, or show a QR ----------
let receipt = null;

// "Ticket" button right after an order (only for people allowed to make tickets)
function offerTicket(container, orderId, alreadySent) {
  if (!can('tickets') || !orderId) return;
  if (alreadySent) container.append(' Ticket envoyé sur la carte.');
  const b = el('button', 'inline-ticket', 'Ticket');
  b.type = 'button';
  b.addEventListener('click', () => openReceipt(orderId));
  container.append(' ', b);
}

async function openReceipt(orderId) {
  try {
    receipt = await call('GET', `/api/receipt/${orderId}`);
  } catch (err) {
    alertMsg(err.message);
    return;
  }
  const r = receipt;
  $('rdTitle').textContent = `Ticket n° ${r.number}`;
  const who = r.customer ? r.customer.firstName : r.label;
  $('rdSub').textContent = `${money(r.totalCents)}${who ? ` · ${who}` : ''} · ${timeAgo(r.at)}`;
  $('rdMsg').textContent = '';
  $('rdMsg').className = 'msg';
  showBigQr(false);
  $('rdSend').hidden = !r.customer;
  if (r.customer) setSendLabel();

  // the paper comes out of the printer
  const paper = renderReceipt(r);
  $('rdFeed').replaceChildren(paper);
  $('rdFeed').classList.remove('feeding');
  void $('rdFeed').offsetWidth;
  $('rdFeed').classList.add('feeding');
  if (!$('receiptDialog').open) $('receiptDialog').showModal();
  $('rdPrint').focus();
}

function setSendLabel() {
  $('rdSend').textContent = receipt.sentAt
    ? `Renvoyer sur la carte de ${receipt.customer.firstName}`
    : `Envoyer sur la carte de ${receipt.customer.firstName}`;
}

function alertMsg(text) {
  const node = !$('view-ventes').hidden ? $('salesNote') || $('msg') : $('msg');
  if (node) { node.textContent = text; node.className = 'msg bad'; }
}

$('rdPrint').addEventListener('click', () => {
  $('printSheet').replaceChildren();
  $('receiptPrint').replaceChildren(renderReceipt(receipt));
  window.print();
});

$('rdSend').addEventListener('click', async () => {
  const out = $('rdMsg');
  $('rdSend').disabled = true;
  try {
    await call('POST', `/api/receipt/${receipt.id}/send`);
    receipt.sentAt = new Date().toISOString();
    setSendLabel();
    out.className = 'msg good';
    out.textContent = `Ticket ajouté sur la carte de ${receipt.customer.firstName}, sans notification. Il est dans « Mon dernier ticket ».`;
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  } finally {
    $('rdSend').disabled = false;
  }
});

function showBigQr(on) {
  $('rdBigQr').hidden = !on;
  $('rdFeed').hidden = on;
  $('rdQr').setAttribute('aria-pressed', String(on));
  $('rdQr').textContent = on ? 'Revenir au ticket' : 'Montrer le QR au client';
  if (on) {
    const q = window.qrcode(0, 'M');
    q.addData(receipt.url);
    q.make();
    $('rdBigQrCode').innerHTML = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }
}
$('rdQr').addEventListener('click', () => showBigQr($('rdBigQr').hidden));
$('rdClose').addEventListener('click', () => $('receiptDialog').close());
$('receiptDialog').addEventListener('click', (e) => { if (e.target === $('receiptDialog')) $('receiptDialog').close(); });

// ---------- Ticket settings, with a live preview ----------
let ticketSettings = null;
const SAMPLE = {
  number: '000128', label: 'Table 4', staffName: null,
  items: [
    { name: 'Assiette mixte grillée', qty: 1, priceCents: 1650 },
    { name: 'Houmous', qty: 2, priceCents: 600 },
    { name: 'Citronnade maison', qty: 2, priceCents: 400 },
  ],
  vatRates: [10, 10, 10],
};

async function loadTicketSettings() {
  const d = await call('GET', '/api/owner/receipt');
  ticketSettings = d.settings;
  $('tName').value = ticketSettings.name;
  $('tAddress').value = ticketSettings.address;
  $('tSiret').value = ticketSettings.siret;
  $('tVat').value = ticketSettings.vatNumber;
  $('tFooter').value = ticketSettings.footer;
  $('tAuto').checked = ticketSettings.autoSend;
  drawTicketPreview();
}

function formTicketSettings() {
  return {
    name: $('tName').value.trim(), address: $('tAddress').value.trim(), siret: $('tSiret').value.trim(),
    vatNumber: $('tVat').value.trim(), footer: $('tFooter').value.trim(), autoSend: $('tAuto').checked,
  };
}

function drawTicketPreview() {
  const items = SAMPLE.items;
  const total = items.reduce((s, i) => s + i.priceCents * i.qty, 0);
  const ht = Math.round(total / 1.1);
  $('ticketPreview').replaceChildren(renderReceipt({
    ...SAMPLE, at: new Date().toISOString(), staffName: me ? me.name : null,
    items, totalCents: total, htCents: ht, vat: [{ rate: 10, vatCents: total - ht }],
    customer: null, url: `${location.origin}/r/exemple`, shop: formTicketSettings(),
  }));
}
['tName', 'tAddress', 'tSiret', 'tVat', 'tFooter'].forEach((id) => $(id).addEventListener('input', drawTicketPreview));

$('ticketForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('tMsg');
  try {
    const d = await call('PUT', '/api/owner/receipt', formTicketSettings());
    ticketSettings = d.settings;
    out.className = 'msg good';
    out.textContent = 'Ticket enregistré. Les prochains tickets utiliseront ces informations.';
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  }
});


// ---------- "Comme d'habitude": one tap repeats the customer's last order ----------
function drawUsual() {
  const last = (current?.lastOrder || []).filter((d) => menu.some((m) => m.id === d.id));
  $('usualBtn').hidden = last.length === 0;
  $('usualDishes').textContent = last.map((d) => `${d.qty} × ${d.name}`).join(', ');
}
$('usualBtn').addEventListener('click', () => {
  (current?.lastOrder || []).forEach((d) => {
    if (menu.some((m) => m.id === d.id)) cart.set(d.id, (cart.get(d.id) || 0) + d.qty);
  });
  $('usualBtn').hidden = true;
  drawMenu(); drawTicket();
});

// ---------- Commandes: everything the team takes, live, for the cashier ----------
let ordersScope = 'open';
let knownOrders = null; // ids already shown, to highlight new ones

const METHOD = { especes: 'Espèces', carte: 'Carte' };
let canReceive = false;

async function loadOrders() {
  const d = await call('GET', `/api/orders?scope=${ordersScope}`);
  canReceive = d.canReceive;
  setOrdersBadge(d.openCount);
  $('openCount').textContent = d.openCount ? String(d.openCount) : '';
  $('heldCount').textContent = d.heldCount ? String(d.heldCount) : '';
  $('heldTab').firstChild.textContent = canReceive ? 'Chez les serveurs ' : 'À remettre ';
  const sub = {
    open: d.openCount ? `${d.openCount} commande${d.openCount > 1 ? 's' : ''} en attente de paiement.` : 'Les commandes prises par toute l\'équipe arrivent ici.',
    held: d.heldCount
      ? (canReceive ? `${money(d.heldCents)} encaissés par les serveurs, pas encore remis à la caisse.` : `Vous avez ${money(d.heldCents)} à remettre à la caisse.`)
      : 'Aucun argent en attente : tout est à la caisse.',
    paid: `${d.paidToday} commande${d.paidToday > 1 ? 's' : ''} payée${d.paidToday > 1 ? 's' : ''} aujourd'hui · ${money(d.paidTodayCents)} à la caisse`,
  };
  $('ordersSub').textContent = sub[ordersScope];

  const fresh = new Set(ordersScope === 'open' && knownOrders ? d.orders.filter((o) => !knownOrders.has(o.id)).map((o) => o.id) : []);
  if (ordersScope === 'open') knownOrders = new Set(d.orders.map((o) => o.id));

  if (d.orders.length === 0) {
    const text = {
      open: ['Aucune commande à encaisser', 'Les nouvelles commandes des serveurs apparaissent ici toutes seules.'],
      held: ['Tout l\'argent est à la caisse', 'Quand un serveur encaisse un client, la somme apparaît ici jusqu\'à ce que la caisse la reçoive.'],
      paid: ['Rien d\'encaissé pour l\'instant aujourd\'hui', 'Les commandes payées s\'affichent ici jusqu\'à minuit.'],
    }[ordersScope];
    const empty = el('div', 'board-empty');
    empty.append(el('strong', '', text[0]), el('span', '', text[1]));
    $('orderBoard').replaceChildren(empty);
    return;
  }

  if (ordersScope !== 'held') {
    $('orderBoard').replaceChildren(...d.orders.map((o) => orderCard(o, fresh.has(o.id))));
    return;
  }
  // Money held: one band per waiter (total, cash / card, since when), then his orders
  const nodes = [];
  d.held.forEach((h) => {
    nodes.push(handoverBand(h));
    d.orders.filter((o) => o.collectedBy === h.staffId).forEach((o) => nodes.push(orderCard(o, false)));
  });
  $('orderBoard').replaceChildren(...nodes);
}

function handoverBand(h) {
  const band = el('section', 'handover');
  const avatar = el('span', 'avatar', initials(h.name || '?'));
  const text = el('div', 'handover-text');
  const mine = me && h.staffId === me.id && !canReceive;
  text.append(
    el('strong', '', mine ? `Vous avez ${money(h.cents)} à remettre à la caisse` : `${h.name} a ${money(h.cents)} à remettre`),
    el('span', '', [
      `${h.orders} commande${h.orders > 1 ? 's' : ''}`,
      h.cashCents ? `espèces ${money(h.cashCents)}` : '',
      h.cardCents ? `carte ${money(h.cardCents)}` : '',
      `depuis ${timeAgo(h.since).replace(/^il y a /, '')}`,
    ].filter(Boolean).join(' · ')),
  );
  band.append(avatar, text);
  if (canReceive) {
    const all = el('button', 'btn primary', `Tout recevoir · ${money(h.cents)}`);
    all.type = 'button';
    all.addEventListener('click', async () => {
      if (!all.dataset.armed) {
        all.dataset.armed = '1';
        all.textContent = `Confirmer : ${money(h.cents)} reçus de ${h.name}`;
        setTimeout(() => { delete all.dataset.armed; all.textContent = `Tout recevoir · ${money(h.cents)}`; }, 4000);
        return;
      }
      all.disabled = true;
      try {
        await call('POST', '/api/orders/receive-all', { staffId: h.staffId });
        band.classList.add('leaving');
        setTimeout(loadOrders, 260);
      } catch (err) { all.disabled = false; all.textContent = err.message; }
    });
    band.append(all);
  }
  return band;
}

function orderCard(o, isNew) {
  const card = el('article', `order-card is-${o.status}` + (isNew ? ' is-new' : ''));
  const head = el('header', 'oc-head');
  const who = el('div', 'oc-who');
  who.append(el('strong', '', o.firstName || o.label || 'Sans nom'));
  if (o.firstName) who.append(el('span', 'tag-card', `carte ${o.stamps}/${goal || 8}`));
  head.append(who, el('span', 'oc-time', timeAgo(o.at)));
  card.append(head);

  const list = el('ul', 'oc-items');
  o.items.forEach((i) => {
    const li = el('li');
    li.append(el('span', 'oc-qty', `${i.qty}×`), el('span', '', i.name), el('span', 'oc-price', money(i.priceCents * i.qty)));
    list.append(li);
  });
  card.append(list);

  // who did what: taken by, collected by, received by
  const trail = [];
  if (o.status === 'open') {
    if (o.byName) trail.push(`Prise par ${o.byName}`);
    if (o.updatedAt) trail.push(`complétée ${timeAgo(o.updatedAt)}${o.updatedByName ? ` par ${o.updatedByName}` : ''}`);
  } else {
    trail.push(`${METHOD[o.method] || 'Payée'} · encaissée par ${o.collectedByName || o.paidByName || '?'} ${timeAgo(o.collectedAt || o.paidAt)}`);
    if (o.status === 'paid' && o.paidByName && o.paidByName !== o.collectedByName) trail.push(`reçue par ${o.paidByName} ${timeAgo(o.paidAt)}`);
  }
  const foot = el('footer', 'oc-foot');
  const meta = el('small', 'oc-meta', trail.join(', '));
  foot.append(el('strong', 'oc-total', money(o.totalCents)), meta);
  if (o.status === 'collected') foot.prepend(el('span', 'oc-state', `Argent chez ${o.collectedByName || '?'}`));
  card.append(foot);

  const actions = el('div', 'oc-actions');
  const button = (label, cls, fn) => {
    const b = el('button', `btn ${cls}`, label);
    b.type = 'button';
    b.addEventListener('click', fn);
    actions.append(b);
    return b;
  };
  const act = async (b, url, body) => {
    b.disabled = true;
    try {
      await call('POST', url, body);
      card.classList.add('leaving');
      setTimeout(loadOrders, 260);
    } catch (err) {
      b.disabled = false;
      meta.textContent = err.message;
    }
  };

  if (can('tickets')) button('Ticket', 'quiet', () => openReceipt(o.id));
  if (o.status === 'open') {
    if (can('caisse')) button('Ajouter', 'quiet', () => startAdding(o)).title = 'Ajouter des plats à cette commande';
    // Encaisser → choose how the customer paid
    const pay = button('Encaisser', 'primary', () => {
      const choice = el('div', 'oc-pay');
      choice.append(el('span', 'oc-pay-q', `Le client a payé ${money(o.totalCents)} en :`));
      const row = el('div', 'oc-pay-row');
      Object.entries(METHOD).forEach(([key, label]) => {
        const b = el('button', 'btn primary', label);
        b.type = 'button';
        b.addEventListener('click', () => act(b, `/api/orders/${o.id}/collect`, { method: key }));
        row.append(b);
      });
      const cancel = el('button', 'btn quiet', 'Retour');
      cancel.type = 'button';
      cancel.addEventListener('click', () => { choice.replaceWith(actions); });
      row.append(cancel);
      choice.append(row);
      actions.replaceWith(choice);
    });
    pay.title = canReceive ? 'L\'argent arrive directement à la caisse' : 'L\'argent sera chez vous jusqu\'à ce que vous le remettiez à la caisse';
  }
  if (o.status === 'collected' && canReceive) {
    const r = button('Reçue', 'primary', () => act(r, `/api/orders/${o.id}/receive`));
    r.title = `Vous avez reçu l'argent de ${o.collectedByName}`;
  }
  if (o.status === 'paid' && canReceive) {
    const u = button('Annuler l\'encaissement', 'quiet', () => act(u, `/api/orders/${o.id}/reopen`));
  }
  if (actions.children.length) card.append(actions);
  return card;
}

document.querySelectorAll('#ordersScope button').forEach((b) => b.addEventListener('click', () => {
  ordersScope = b.dataset.scope;
  document.querySelectorAll('#ordersScope button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  loadOrders();
}));

function setOrdersBadge(n) {
  const changed = $('ordersBadge').hidden === Boolean(n);
  $('ordersBadge').hidden = !n;
  $('ordersBadge').textContent = n > 99 ? '99+' : String(n);
  if (changed) foldNav();
}
async function refreshOrdersBadge() {
  if (!can('commandes')) return;
  try { setOrdersBadge((await call('GET', '/api/orders/count')).openCount); } catch { /* next time */ }
}

// Live: the page every 5 s while open, the badge every 15 s
setInterval(() => {
  if (!me || document.visibilityState !== 'visible' || !can('commandes')) return;
  // don't redraw while someone is choosing cash / card or confirming
  const busy = document.querySelector('#orderBoard .oc-pay, #orderBoard [data-armed]');
  if (!$('view-commandes').hidden && !busy) loadOrders().catch(() => {});
}, 5000);
setInterval(() => { if (me && document.visibilityState === 'visible') refreshOrdersBadge(); }, 15000);


// ---------- Add dishes to an order that is not paid yet ----------

function startAdding(o) {
  if (typeof clearCustomer === 'function') clearCustomer();
  clearCart();
  addTarget = { id: o.id, name: o.firstName || o.label || `n° ${o.id}` };
  $('mbMsg').textContent = '';
  if (location.hash === '#menu') { drawBrowser(true); drawBrowserTicket(); } else location.hash = 'menu';
}

function stopAdding() {
  addTarget = null;
  clearCart();
  drawBrowserTicket();
}
$('mbCancelAdd').addEventListener('click', () => {
  stopAdding();
  $('mbMsg').textContent = '';
  if (can('commandes')) location.hash = 'commandes';
});

async function addToOrder(items, out) {
  if (!items.length) { out.className = 'msg mb-msg bad'; out.textContent = 'Choisissez au moins un plat à ajouter.'; return; }
  try {
    const target = addTarget;
    const r = await call('POST', `/api/orders/${target.id}/items`, { items });
    stopAdding();
    out.className = 'msg mb-msg good';
    out.textContent = `${money(r.addedCents)} ajoutés à la commande ${target.name}. Nouveau total : ${money(r.totalCents)}.`;
    offerTicket(out, target.id);
    if (can('commandes')) setTimeout(() => { if (location.hash === '#menu' && !addTarget && cart.size === 0) location.hash = 'commandes'; }, 1600);
  } catch (err) {
    out.className = 'msg mb-msg bad';
    out.textContent = err.message;
  }
}
