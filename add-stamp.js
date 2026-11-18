const { api, ISSUER_ID } = require('./google');

const GOAL = 8;
const customerId = process.argv[2] || 'karim_001';
const cardId = `${ISSUER_ID}.${customerId}`;

async function main() {
    const card = await api('GET', `/loyaltyObject/${cardId}`);
    const current = parseInt(card.loyaltyPoints?.balance?.string) || 0;
    const next = Math.min(current + 1, GOAL);

    await api('PATCH', `/loyaltyObject/${cardId}`, {
        loyaltyPoints: { label: 'Visites', balance: { string: `${next} / ${GOAL}` } },
        notifyPreference: 'notifyOnUpdate',
    });

    console.log(`✅ ${customerId}: ${current} → ${next} / ${GOAL}`);
    if (next === GOAL) console.log('🎉 Card full: free main dish!');
}

main().catch((err) => {
    console.error('❌', err.response?.status || '', err.response?.data?.error?.message || err.message);
});