const jwt = require('jsonwebtoken');
const { api, credentials, ISSUER_ID } = require('./google');

const PROGRAM_ID = `${ISSUER_ID}.zaatar_kitchen`;
const GOAL = 8;

// "Voir le menu" button on the card. BASE_URL = the address of this app (in .env)
function menuLink(customerId) {
  return {
    uris: [{ id: 'menu', uri: `${process.env.BASE_URL || 'http://localhost:3000'}/m/${customerId}`, description: 'Voir le menu' }],
  };
}

// Adds (or refreshes) the "Voir le menu" button on a card that already exists
async function addMenuLink(customerId) {
  await api('PATCH', `/loyaltyObject/${ISSUER_ID}.${customerId}`, { linksModuleData: menuLink(customerId) });
}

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
    linksModuleData: menuLink(customerId),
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

// Builds a Google Wallet message. If endsAt is set, Google hides it after that date.
function buildMessage({ id, header, body, endsAt }) {
  const message = { id, header, body };
  if (endsAt) {
    message.displayInterval = {
      start: { date: new Date().toISOString() },
      end: { date: new Date(endsAt).toISOString() },
    };
  }
  return message;
}

// Adds a message to ONE customer's card. Google shows it on the card and sends
// a Wallet notification to the phone (max 3 notifications per card per 24 hours).
async function sendMessageToCard(customerId, offer) {
  await api('POST', `/loyaltyObject/${ISSUER_ID}.${customerId}/addMessage`, {
    message: { ...buildMessage(offer), messageType: 'TEXT_AND_NOTIFY' },
  });
}

// Changes (offer) or removes (offer = null) a message already on a card.
// Returns false if this card doesn't have the message. No notification is sent.
async function changeMessageOnCard(customerId, messageId, offer) {
  const cardId = `${ISSUER_ID}.${customerId}`;
  const card = await api('GET', `/loyaltyObject/${cardId}`);
  const messages = card.messages || [];
  if (!messages.some((m) => m.id === messageId)) return false;

  const updated = offer
    ? messages.map((m) => (m.id === messageId ? { ...buildMessage({ ...offer, id: messageId }), messageType: m.messageType || 'TEXT' } : m))
    : messages.filter((m) => m.id !== messageId);

  await api('PATCH', `/loyaltyObject/${cardId}`, { messages: updated });
  return true;
}

// The receipt on the card: a "Mon dernier ticket" link under "Voir le menu", and a short
// message that replaces the previous ticket message. messageType TEXT = no notification,
// so it doesn't use one of the 3 daily notifications Google allows.
async function sendReceiptToCard(customerId, { url, header, body }) {
  const cardId = `${ISSUER_ID}.${customerId}`;
  const links = menuLink(customerId);
  links.uris.push({ id: 'receipt', uri: url, description: 'Mon dernier ticket' });
  await api('PATCH', `/loyaltyObject/${cardId}`, { linksModuleData: links });
  const replaced = await changeMessageOnCard(customerId, 'receipt', { header, body });
  if (!replaced) {
    await api('POST', `/loyaltyObject/${cardId}/addMessage`, {
      message: { id: 'receipt', header, body, messageType: 'TEXT' },
    });
  }
}

module.exports = { sendReceiptToCard, createSaveLink, addMenuLink, setCardStamps, sendMessageToCard, changeMessageOnCard, GOAL, PROGRAM_ID };
