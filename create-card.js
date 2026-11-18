const jwt = require('jsonwebtoken');
const { credentials, ISSUER_ID } = require('./google');

const customerId = 'karim_001';

const card = {
  id: `${ISSUER_ID}.${customerId}`,
  classId: `${ISSUER_ID}.zaatar_kitchen`,
  state: 'ACTIVE',
  accountId: customerId,
  accountName: 'Karim',
  loyaltyPoints: {
    label: 'Visites',
    balance: { string: '1 / 8' },
  },
  barcode: {
    type: 'QR_CODE',
    value: customerId,
    alternateText: customerId,
  },
  textModulesData: [
    { id: 'reward', header: 'Récompense', body: '8e visite : plat principal offert' },
  ],
};

const token = jwt.sign(
  {
    iss: credentials.client_email,
    aud: 'google',
    typ: 'savetowallet',
    payload: { loyaltyObjects: [card] },
  },
  credentials.private_key,
  { algorithm: 'RS256' }
);

console.log('✅ Open this link to add the card:');
console.log(`https://pay.google.com/gp/v/save/${token}`);