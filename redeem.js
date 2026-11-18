const { api, ISSUER_ID } = require('./google');

const GOAL = 8;
const customerId = process.argv[2] || 'karim_001';
const cardId = `${ISSUER_ID}.${customerId}`;

async function main() {
  const card = await api('GET', `/loyaltyObject/${cardId}`);
  const current = parseInt(card.loyaltyPoints?.balance?.string) || 0;

  if (current < GOAL) {
    console.log(`⛔ Not yet: ${current} / ${GOAL}. ${GOAL - current} visit(s) left.`);
    return;
  }

  await api('PATCH', `/loyaltyObject/${cardId}`, {
    loyaltyPoints: { label: 'Visites', balance: { string: `0 / ${GOAL}` } },
    notifyPreference: 'notifyOnUpdate',
  });

  console.log(`🎉 Free dish given to ${customerId}. Card reset to 0 / ${GOAL}.`);
}

main().catch((err) => {
  console.error('❌', err.response?.status || '', err.response?.data?.error?.message || err.message);
});