const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const money = (cents) => (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
const TONES = ['olive', 'sumac', 'sesame', 'mint', 'plum', 'slate'];
const initialsOf = (name) => name.replace(/\(.*?\)/g, '').split(/[\s'’-]+/).filter((w) => w.length > 2 || /^[A-ZÀ-Ý]/.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || name[0];

let dishes = [];
let cats = [];
let open = -1;
const tone = (c) => TONES[cats.indexOf(c) % TONES.length];

function plate(d, big) {
  const p = el('span', `plate ${tone(d.category)}${big ? ' big' : ''}`);
  p.append(el('span', '', initialsOf(d.name)));
  return p;
}

// ----- the customer's own card (from /m/<card id>) -----
async function loadCard() {
  const table = new URLSearchParams(location.search).get('table');
  if (table && /^\d{1,3}$/.test(table)) {
    $('gTable').textContent = `Table ${table}`;
    $('gTable').hidden = false;
  }
  const id = location.pathname.split('/')[2];
  if (!id) { $('gJoin').hidden = false; return; }
  try {
    const res = await fetch(`/api/public/card/${encodeURIComponent(id)}`);
    if (!res.ok) { $('gJoin').hidden = false; return; }
    const c = await res.json();
    const left = Math.max(0, c.goal - c.stamps);
    $('gHello').textContent = `Bonjour ${c.firstName}`;
    $('gLeft').textContent = left === 0
      ? 'Votre carte est pleine : votre plat principal est offert !'
      : `${c.stamps} / ${c.goal} visites · plus que ${left} avant votre plat offert`;
    const box = $('gStamps');
    for (let i = 0; i < c.goal; i++) {
      const slot = el('div', 'slot');
      if (i < c.stamps) {
        slot.classList.add('on');
        const ink = el('span', 'ink');
        ink.style.setProperty('--r', `${((i * 37) % 22) - 11}deg`);
        slot.append(ink);
      } else if (i === c.goal - 1) slot.classList.add('gift');
      box.append(slot);
    }
    $('gCard').hidden = false;
  } catch { /* the menu still works without the card */ }
}

// ----- the menu -----
async function loadMenu() {
  dishes = await (await fetch('/api/public/menu')).json();
  cats = [...new Set(dishes.map((d) => d.category))];

  if (dishes.length === 0) {
    $('gList').replaceChildren(el('p', 'g-loading', 'La carte arrive bientôt.'));
    return;
  }

  const nav = $('gCats');
  nav.replaceChildren($('gIndicator'), ...cats.map((c, i) => {
    const b = el('button', 'mb-cat-btn', c);
    b.type = 'button';
    b.dataset.i = i;
    b.addEventListener('click', () => $(`cat-${i}`).scrollIntoView({ behavior: 'smooth' }));
    return b;
  }));

  $('gList').replaceChildren(...cats.map((c, i) => {
    const sec = el('section', 'g-section');
    sec.id = `cat-${i}`;
    sec.dataset.i = i;
    sec.append(el('h2', '', c));
    dishes.forEach((d, index) => {
      if (d.category !== c) return;
      const row = el('button', 'g-dish');
      row.type = 'button';
      const text = el('span', 'g-dish-text');
      text.append(el('span', 'g-dish-name', d.name));
      if (d.description) text.append(el('span', 'g-dish-desc', d.description));
      if (d.popular) text.append(el('span', 'g-pop', 'Populaire'));
      row.append(plate(d), text, el('span', 'g-dish-price', money(d.priceCents)));
      row.addEventListener('click', () => openDish(index));
      sec.append(row);
    });
    return sec;
  }));

  setActive(0);
  // highlight the category being read
  const spy = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) setActive(Number(e.target.dataset.i)); });
  }, { rootMargin: '-70px 0px -65% 0px' });
  document.querySelectorAll('.g-section').forEach((s) => spy.observe(s));
}

function setActive(i) {
  const nav = $('gCats');
  const btns = nav.querySelectorAll('.mb-cat-btn');
  btns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.i) === i)));
  const active = btns[i];
  if (!active) return;
  $('gIndicator').style.width = `${active.offsetWidth}px`;
  $('gIndicator').style.transform = `translateX(${active.offsetLeft}px)`;
  active.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
}

// ----- dish detail sheet -----
function openDish(index) {
  open = index;
  const d = dishes[index];
  const p = $('gPlate');
  p.className = `plate big ${tone(d.category)}`;
  $('gInitials').textContent = initialsOf(d.name);
  $('gCat').textContent = d.popular ? `${d.category} · Populaire` : d.category;
  $('gName').textContent = d.name;
  $('gDesc').textContent = d.description || '';
  $('gDesc').hidden = !d.description;
  $('gPrice').textContent = money(d.priceCents);
  $('gPos').textContent = `${index + 1} / ${dishes.length}`;
  for (const node of [p, $('gInfo')]) { node.classList.remove('swap'); void node.offsetWidth; node.classList.add('swap'); }
  $('gSheet').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeDish() {
  $('gSheet').hidden = true;
  document.body.style.overflow = '';
  open = -1;
}
const step = (n) => openDish((open + n + dishes.length) % dishes.length);
$('gPrev').addEventListener('click', () => step(-1));
$('gNext').addEventListener('click', () => step(1));
$('gClose').addEventListener('click', closeDish);
$('gBackdrop').addEventListener('click', closeDish);
document.addEventListener('keydown', (e) => {
  if (open < 0) return;
  if (e.key === 'Escape') closeDish();
  if (e.key === 'ArrowRight') step(1);
  if (e.key === 'ArrowLeft') step(-1);
});
let startX = null;
document.querySelector('.g-panel').addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
document.querySelector('.g-panel').addEventListener('touchend', (e) => {
  if (startX === null) return;
  const dx = e.changedTouches[0].clientX - startX;
  if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
  startX = null;
});

loadCard();
loadMenu();
