const { api, ISSUER_ID } = require('./google');

const customerId = process.argv[2] || 'karim_001';

api('GET', `/loyaltyObject/${ISSUER_ID}.${customerId}`)
  .then((card) => {
    console.log('Name:   ', card.accountName);
    console.log('Visits: ', card.loyaltyPoints?.balance?.string);
    console.log('QR:     ', card.barcode?.value);
    console.log('State:  ', card.state);
  })
  .catch((err) => console.error('❌', err.response?.data?.error?.message || err.message));