// Draws a ticket ("note") from the data sent by the server.
// Used by the till (preview + print), the "Ticket" settings preview and the customer's e-ticket page.
(function () {
  const euro = (cents) => (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  const rate = (r) => `${String(r).replace('.', ',')} %`;

  function node(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  // QR code as SVG (qrcode-generator, served at /vendor/qrcode.js)
  function qr(text) {
    const q = window.qrcode(0, 'M');
    q.addData(text);
    q.make();
    const box = node('div', 'r-qr');
    box.innerHTML = q.createSvgTag({ cellSize: 3, margin: 0, scalable: true });
    box.querySelector('svg').setAttribute('aria-label', 'QR code du ticket');
    return box;
  }

  function line(left, right, className) {
    const row = node('div', 'r-row' + (className ? ` ${className}` : ''));
    row.append(node('span', '', left), node('span', '', right));
    return row;
  }

  window.renderReceipt = function renderReceipt(r, { showQr = true } = {}) {
    const paper = node('article', 'receipt');
    const shop = r.shop || {};

    const head = node('header', 'r-head');
    head.append(node('h3', 'r-name', shop.name || ''));
    if (shop.address) head.append(node('p', 'r-address', shop.address));
    const ids = [shop.siret && `SIRET ${shop.siret}`, shop.vatNumber && `TVA ${shop.vatNumber}`].filter(Boolean);
    if (ids.length) head.append(node('p', 'r-ids', ids.join('\n')));
    paper.append(head);

    const when = new Date(r.at);
    const meta = node('div', 'r-meta');
    meta.append(
      line(`Note n° ${r.number}`, when.toLocaleDateString('fr-FR')),
      line(r.staffName ? `Servi par ${r.staffName}` : '', when.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })),
    );
    if (r.customer) meta.append(line(`Client fidèle : ${r.customer.firstName}`, ''));
    else if (r.label) meta.append(line(`Pour : ${r.label}`, ''));
    paper.append(meta);

    const items = node('div', 'r-items');
    r.items.forEach((i) => {
      const row = node('div', 'r-item');
      row.append(
        node('span', 'r-qty', `${i.qty} ×`),
        node('span', 'r-dish', i.name),
        node('span', 'r-price', euro(i.priceCents * i.qty)),
      );
      if (i.qty > 1) row.append(node('span', 'r-unit', `${euro(i.priceCents)} l'unité`));
      items.append(row);
    });
    paper.append(items);

    const total = node('div', 'r-total');
    total.append(node('span', '', 'Total TTC'), node('strong', '', euro(r.totalCents)));
    paper.append(total);

    const vat = node('div', 'r-vat');
    vat.append(line('Total HT', euro(r.htCents)));
    r.vat.forEach((v) => vat.append(line(`TVA ${rate(v.rate)}`, euro(v.vatCents))));
    paper.append(vat);

    if (r.customer) {
      const card = node('div', 'r-card');
      const left = Math.max(0, r.customer.goal - r.customer.stamps);
      card.append(
        node('strong', '', `Carte de fidélité : ${r.customer.stamps} / ${r.customer.goal}`),
        node('span', '', left === 0 ? 'Votre prochain plat est offert !' : `Plus que ${left} visite${left > 1 ? 's' : ''} avant votre plat offert.`),
      );
      paper.append(card);
    }

    if (showQr && r.url) {
      const keep = node('div', 'r-keep');
      keep.append(qr(r.url), node('span', '', 'Scannez pour garder ce ticket sur votre téléphone.'));
      paper.append(keep);
    }

    if (shop.footer) paper.append(node('p', 'r-footer', shop.footer));
    paper.append(node('p', 'r-legal', 'Ce ticket ne remplace pas le justificatif de paiement de la caisse.'));
    return paper;
  };
})();
