const $ = (id) => document.getElementById(id);
const pin = $('pin');
const MAX_PIN = 8;

// ---------- server calls ----------
async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-owner-pin': pin.value },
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
  sessionStorage.removeItem('ownerPin');
  pin.value = '';
  drawDots();
  $('app').hidden = true;
  $('lock').hidden = false;
  $('lockMsg').textContent = message || '';
}

async function tryLogin() {
  if (!pin.value) return;
  try {
    await call('POST', '/api/owner/login');
    sessionStorage.setItem('ownerPin', pin.value);
    $('lock').hidden = true;
    $('app').hidden = false;
    loadStats();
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
    col.append(track, el('span', 'day', i % 2 === 1 || i === daily.length - 1 ? fmtDay(d.day) : ''));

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
  const t = data.totals;
  $('tCustomers').textContent = t.customers;
  $('tWeek').textContent = t.visitsWeek;
  $('tReturning').textContent = t.returning;
  $('tRewards').textContent = t.rewards;

  drawChart(data.daily);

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
      el('td', '', c.firstName),
      el('td', '', `${c.stamps} / ${data.goal}`),
      el('td', '', String(c.rewards)),
      el('td', '', fmtDate(c.joined)),
      action,
    );
    return tr;
  }));

  // "Pour qui" list: everyone + each customer
  const select = $('oTarget');
  const keep = select.value;
  select.replaceChildren(new Option('Tous les clients', ''), ...data.customers.map((c) => new Option(c.firstName, c.id)));
  select.value = data.customers.some((c) => c.id === keep) ? keep : '';
  updateSendLabel();

  lastMessages = data.messages;
  $('history').replaceChildren(...data.messages.map((m) => {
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

// ---------- start ----------
pin.value = sessionStorage.getItem('ownerPin') || '';
drawDots();
if (pin.value) tryLogin();
