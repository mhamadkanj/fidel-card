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
const VIEWS = ['caisse', 'apercu', 'offres', 'relances', 'clients'];
const OWNER_VIEWS = ['apercu', 'offres', 'relances', 'clients'];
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
  VIEWS.forEach((v) => { $(`view-${v}`).hidden = v !== name; });
  document.querySelectorAll('.side-nav a').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', showView);

// ---------- helpers ----------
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

function drawValue(v) {
  if (!v.avgTicket) {
    $('vAmount').textContent = '? €';
    $('vDetail').textContent = `${v.returnVisits30} visite${v.returnVisits30 > 1 ? 's' : ''} de clients revenus. Indiquez votre ticket moyen pour voir le montant.`;
    return;
  }
  $('vTicket').value = String(v.avgTicket).replace('.', ',');
  $('vAmount').textContent = euros(v.returnVisits30 * v.avgTicket);
  $('vDetail').textContent =
    `${v.returnVisits30} visite${v.returnVisits30 > 1 ? 's' : ''} de clients revenus × ${euros(v.avgTicket, 2)} de ticket moyen. ` +
    `Depuis le début : ${euros(v.returnVisitsAll * v.avgTicket)}.`;
}

$('vForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('vMsg');
  try {
    await call('PUT', '/api/owner/business', { avgTicket: $('vTicket').value });
    out.className = 'msg';
    out.textContent = '';
    loadStats();
  } catch (err) {
    out.className = 'msg bad';
    out.textContent = err.message;
  }
});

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

function showCustomer(newIndex) {
  const c = current;
  const full = c.stamps >= c.goal;
  $('empty').hidden = true;
  $('who').hidden = false;
  $('name').textContent = c.firstName;
  $('since').textContent = c.rewards === 0
    ? 'Pas encore de plat offert'
    : c.rewards === 1 ? '1 plat déjà offert' : `${c.rewards} plats déjà offerts`;
  $('count').textContent = c.stamps;
  $('goal').textContent = c.goal;
  renderStamps(c.stamps, c.goal, newIndex);
  $('stampBtn').className = full ? 'btn quiet wide' : 'btn primary wide';
  $('redeemBtn').className = full ? 'btn reward wide' : 'btn quiet wide';
}

function say(text, good) {
  const el = $('msg');
  el.textContent = text;
  el.className = 'msg ' + (good ? 'good' : 'bad');
}

async function loadCustomer(code) {
  $('emptyMsg').textContent = '';
  try {
    const data = await call('GET', '/api/customer/' + encodeURIComponent(code));
    current = { id: code, ...data };
    showCustomer();
    say('', true);
  } catch (err) {
    current = null;
    $('who').hidden = true;
    $('empty').hidden = false;
    $('emptyMsg').textContent = err.message;
  }
}

$('stampBtn').addEventListener('click', async () => {
  if (!current) return;
  try {
    const data = await call('POST', '/api/stamp', { customerId: current.id });
    current.stamps = data.stamps;
    showCustomer(data.stamps - 1);
    say(data.stamps >= data.goal ? 'Carte complète : le prochain plat est offert.' : 'Tampon ajouté.', true);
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

// ---------- start ----------
pin.value = sessionStorage.getItem('pin') || '';
drawDots();
if (pin.value) tryLogin();
