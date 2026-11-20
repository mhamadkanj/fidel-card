const $ = (id) => document.getElementById(id);

const pin = $('pin');
const MAX_PIN = 8;

function drawDots() {
  $('dots').replaceChildren(...[...pin.value].map(() => document.createElement('span')));
}

function lock(message) {
  sessionStorage.removeItem('pin');
  pin.value = '';
  drawDots();
  $('app').hidden = true;
  $('lock').hidden = false;
  $('lockMsg').textContent = message || '';
  stopScan();
}

function unlock() {
  $('lock').hidden = true;
  $('app').hidden = false;
  $('lockMsg').textContent = '';
}

async function tryLogin() {
  if (!pin.value) return;
  try {
    await call('POST', '/api/login');
    sessionStorage.setItem('pin', pin.value);
    unlock();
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

let current = null;
let scanner = null;
let scanning = false;

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin.value },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !$('app').hidden) {
    lock('Code PIN incorrect. Entrez-le à nouveau.');
  }
  if (!res.ok) throw new Error(data.error || 'Erreur du serveur');
  return data;
}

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
