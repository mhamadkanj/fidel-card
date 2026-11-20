const { api, ISSUER_ID } = require('./google');

api('GET', `/loyaltyClass/${ISSUER_ID}.zaatar_kitchen`)
  .then((program) => {
    const messages = program.messages || [];
    console.log(`📨 ${messages.length} message(s) on the program:`);
    messages.forEach((m) => console.log(`- ${m.header}: ${m.body} (${m.messageType || 'TEXT'})`));
  })
  .catch((err) => console.error('❌', err.response?.data?.error?.message || err.message));