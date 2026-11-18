require('dotenv').config({ quiet: true });
const fs = require('fs');
const { JWT } = require('google-auth-library');
const credentials = JSON.parse(fs.readFileSync(process.env.GOOGLE_KEY_FILE, 'utf8'));
const client = new JWT({
    email: credentials.client_email,
    key: credentials.private_key,
    scopes: ['https://www.googleapis.com/auth/wallet_object.issuer'],
});
const BASE = 'https://walletobjects.googleapis.com/walletobjects/v1';

async function api(method, path, data) {
    async function api(method, path, data) {
        const res = await client.request({ url: BASE + path, method, data });
        return res.data;
    } const res = await client.request({ url: BASE + path, method, data });
    return res.data;
}

module.exports = { api, credentials, ISSUER_ID: process.env.ISSUER_ID };