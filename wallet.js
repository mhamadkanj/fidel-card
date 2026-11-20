const jwt = require('jsonwebtoken');
const { api, credentials, ISSUER_ID } = require('./google');

const PROGRAM_ID = `${ISSUER_ID}.zaatar_kitchen`;
const GOAL = 8;

function createSaveLink(customerId, firstName) {
  const card = {
    id: `${ISSUER_ID}.${customerId}`,
    classId: PROGRAM_ID,
    state: 'ACTIVE',
    accountId: customerId,
    accountName: firstName,
    loyaltyPoints: { label: 'Visites', balance: { string: `1 / ${GOAL}` } },
    barcode: { type: 'QR_CODE', value: customerId, alternateText: customerId },
    textModulesData: [
      { id: 'reward', header: 'Récompense', body: '8e visite : plat principal offert' },
    ],
  };

  const token = jwt.sign(
    { iss: credentials.client_email, aud: 'google', typ: 'savetowallet', payload: { loyaltyObjects: [card] } },
    credentials.private_key,
    { algorithm: 'RS256' }
  );

  return `https://pay.google.com/gp/v/save/${token}`;
}

async function setCardStamps(customerId, stamps) {
  await api('PATCH', `/loyaltyObject/${ISSUER_ID}.${customerId}`, {
    loyaltyPoints: { label: 'Visites', balance: { string: `${stamps} / ${GOAL}` } },
    notifyPreference: 'notifyOnUpdate',
  });
}

module.exports = { createSaveLink, setCardStamps, GOAL, PROGRAM_ID };