const { api, ISSUER_ID } = require('./google');

const program = {
  id: `${ISSUER_ID}.zaatar_kitchen`,
  issuerName: 'Zaatar Kitchen',
  programName: 'Carte fidélité',
  programLogo: {
    sourceUri: { uri: 'https://raw.githubusercontent.com/mhamadkanj/fidelcardassets/refs/heads/main/logo.png.jpg' },
    contentDescription: { defaultValue: { language: 'fr-FR', value: 'Logo' } },
  },
  hexBackgroundColor: '#7a1630',
  countryCode: 'FR',
  reviewStatus: 'UNDER_REVIEW',
};

api('POST', '/loyaltyClass', program)
  .then((data) => console.log('✅ Program created:', data.id))
  .catch((err) => {
    if (err.response?.status === 409) return console.log('ℹ️ Program already exists');
    console.error('❌', err.response?.data?.error?.message || err.message);
  });