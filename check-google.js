const { api, ISSUER_ID } = require('./google');

api('GET', `/loyaltyClass?issuerId=${ISSUER_ID}`)
  .then((data) => console.log('✅ Connected. Programs:', data.resources?.length || 0))
  .catch((err) => console.error('❌', err.response?.data?.error?.message || err.message));