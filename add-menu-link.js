// Adds the "Voir le menu" button to every card that already exists.
// Run once: node add-menu-link.js
const db = require('./db');
const { addMenuLink } = require('./wallet');

(async () => {
  const customers = db.prepare('SELECT id, first_name FROM customers').all();
  let done = 0;
  for (const c of customers) {
    try {
      await addMenuLink(c.id);
      done++;
      console.log('✅', c.first_name);
    } catch (err) {
      console.log('⏭️ ', c.first_name, '(card not saved in Google Wallet)', err.response?.data?.error?.message || '');
    }
  }
  console.log(`\nDone: ${done} card(s) now have "Voir le menu".`);
})();
