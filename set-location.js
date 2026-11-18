const { api, ISSUER_ID } = require('./google');

const programId = `${ISSUER_ID}.zaatar_kitchen`;

const locations = [
  { latitude: 48.8966468, longitude: 2.2184006 },
];

api('PATCH', `/loyaltyClass/${programId}`, {
  merchantLocations: locations,
  reviewStatus: 'UNDER_REVIEW',
})
  .then((data) => console.log('✅ Location saved:', data.merchantLocations))
  .catch((err) => console.error('❌', err.response?.data?.error?.message || err.message));