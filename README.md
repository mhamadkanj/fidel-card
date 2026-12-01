# fidel-card

A loyalty card for restaurants that lives in **Google Wallet**. Around the card sits a small restaurant web app: ordering, a live orders board for the cashier, tickets, sales stats, offers and team access.

The customer signs up in 10 seconds and adds the card to their phone. Each visit adds a stamp, and after 8 visits the next dish is free. The restaurant can send offers and "we miss you" messages straight to the card, and the phone shows the card on the lock screen when the customer walks near the restaurant.

Test restaurant used during development: **Zaatar Kitchen** (Nanterre).

---

## What it does

### For the customer (the Wallet card)
- Sign-up page (`/join`): first name and RGPD consent, then "Add to Google Wallet".
- Stamps on the card (goal: 8 visits = free main dish).
- Offers and win-back reminders appear on the card, and can come with a notification.
- Nearby alert: the card shows up when the customer is close to the restaurant.
- "Voir le menu" link → the restaurant's menu on the phone (`/m/:id`).
- "Mon dernier ticket" link → the latest ticket online (`/r/:token`).

### For the team (the app at `/app`)
Everyone logs in with their **own PIN** and only sees the parts the owner gave them.

| Section | What it's for |
|---|---|
| **Caisse** | Scan the customer's card (QR) → pick the dishes → validate. This saves the order and adds a stamp. "Comme d'habitude" repeats the customer's last order. |
| **Commandes** | Live board of every order (refreshes every 5 s). **Encaisser** (cash/card), **Ajouter** (add dishes to an open order), **Ticket**. |
| **Menu** | The full menu, for orders without a card ("Pour qui": a name or a table number). |
| **Aperçu** | Owner dashboard: week-vs-week trends, an "À faire" list, a visits/revenue chart, and what the card brought in. |
| **Ventes** | Revenue, average ticket, peak hours, top dishes, best customers, last orders. |
| **Clients** | Card holders, their stamps, how much they spent. |
| **Offres / Relances** | Send offers to the cards; automatic reminders for customers who haven't come back. |
| **Plats / Ticket / QR codes** | Edit the menu (price, VAT), the ticket header, and the printable QR cards for tables. |
| **Équipe** | Owner only: add people, give them access, change or remove their PIN. |

### Cash accountability (two-step payment)
1. A **waiter** presses *Encaisser* (cash or card), and the order becomes "Argent chez Karim".
2. The **cashier** receives the money and presses *Reçue* (or *Tout recevoir* for one waiter).
3. The *Payées aujourd'hui* tab shows the full trail: "Espèces · encaissée par Karim, reçue par Nadia".

If the cashier takes the payment herself, the order is paid right away.

### Roles (presets in Équipe)
| Preset | Access |
|---|---|
| **Serveur** | `caisse`, `commandes` |
| **Caissier** | `caisse`, `commandes`, `reception`, `tickets`, `reglages` |
| **Business et marketing** | `pilotage`, `marketing` |
| **Gérant** (owner) | everything + Équipe |

---

## Tech stack
- **Node.js** (v22 or newer: we use the built-in `node:sqlite`) + **Express 5**
- **SQLite** database file `data.db` (created automatically on first start)
- **Google Wallet API** (loyalty class + one object per customer) through a Google service account
- Plain HTML/CSS/JS in `public/`, with no framework and no build step
- `qrcode-generator` for QR codes, `html5-qrcode` (CDN) to scan cards with the camera

## Project structure
```
server.js          Express app: pages, sign-up, stamps, customer lookup, offers, stats
db.js              SQLite tables (customers, visits, orders, menu, settings…)
google.js          Google auth (service account) + small API helper
wallet.js          Everything that touches the Wallet card: save link, stamps, messages, links
team.js            Team members, hashed PINs, login sessions, permissions (need('…'))
orders.js          Orders board: open → collected → paid, add dishes, money held per waiter
sales.js           Menu CRUD, pricing, orders without card, sales analytics
receipts.js        Tickets: data, VAT, send to the card, public e-ticket
winback.js         Automatic "we miss you" reminders (scheduler)
public/
  app.html/.js     The team app (all sections, hash routing: #caisse, #commandes, …)
  app.css, dashboard.css
  join.html        Customer sign-up
  menu.html/.css/.js   Customer menu page
  receipt.html, receipt.css, receipt-render.js   Ticket (print + e-ticket)
*.js (root)        One-off scripts: create-program, create-card, add-stamp, set-location…
```
`public/staff.*`, `public/dashboard.*` and `public/app-1.html` are old versions and are no longer used.

---

## Getting started

### 1. Requirements
- Node.js **22+** (`node -v`)
- Git
- On Windows, if `npm` is blocked: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

### 2. Install
```bash
git clone https://github.com/mhamadkanj/fidel-card.git
cd fidel-card
npm install
```

### 3. Secrets (not in Git: ask Mohamad)
The secrets are **not on GitHub**, on purpose. You need two things:

1. **`secrets/google-key.json`**: the Google service account key. Get it from Mohamad through a private channel, or better, ask him to add your Google account to the Wallet issuer and create your own key.
2. **`.env`** in the project root:
```ini
ISSUER_ID=3388000000000000000         # Google Wallet issuer id
GOOGLE_KEY_FILE=./secrets/google-key.json
OWNER_PIN=xxxx                        # first start only: creates the "Gérant" account
STAFF_PIN=xxxx                        # first start only: creates the "Caisse" account
STAMP_COOLDOWN_MINUTES=0              # 0 for testing, 120 in production (1 stamp per 2 h)
BASE_URL=http://localhost:3000        # public address once online (used in card links + QR)
```
After the first start, PINs are managed in **Équipe**, and the PINs in `.env` are no longer used.

### 4. Run
```bash
node server.js
```
| Page | URL |
|---|---|
| Customer sign-up | http://localhost:3000/join |
| Team app | http://localhost:3000/app |
| Customer menu | http://localhost:3000/m |

To check that Google is reachable: `node check-google.js`.

### 5. Google Wallet notes
- The issuer is in **demo mode**: only Google accounts added as **test users** in the Pay & Wallet console can save the card. Others see "access by administrator".
- Google allows at most **3 notifications per card per 24 h**, so tickets are sent without a notification.
- Phones can only open the card links and QR codes once the app is online with a public `BASE_URL`.

---

## Working together

### Rules
- **Never commit** `.env`, `secrets/`, `data.db` or `node_modules/` (they are in `.gitignore`). Never paste the key in a chat or an issue.
- **File names in lowercase with dashes** (`receipt-render.js`, not `Receipt render.js`). Windows ignores capital letters, Linux servers don't. To rename only the case: `git mv -f Old.js old.js`.
- Code comments and docs in English; everything the user sees in **French**.
- Prices are stored in **cents** (`1450` = 14,50 €).
- Every new API route must be protected with `need('<permission>')` from `team.js`.

### Git workflow
```bash
git pull                                  # always start from the latest version
git checkout -b feature/kitchen-screen    # one branch per feature
# … work, test …
git add .
git commit -m "Kitchen screen: orders in preparation / ready"
git push -u origin feature/kitchen-screen
```
Then open a **Pull Request** on GitHub, and the other one reviews and merges. Keep `main` working at all times.

### Test data
`data.db` is your own local database. To start clean, stop the server and delete `data.db`: it is recreated empty on the next start. You lose the test customers, menu and team.

---

## Important
- This app **records orders, it is not a certified till** (NF525 in France). The restaurant keeps its own till for payments; "Encaisser" only tracks who took the money.
- In France the ticket is given on request, and a note is required from 25 € TTC. Check legal wording with an accountant before a real launch.
- `GET /customers` is a **test-only** route that lists customers without a PIN. **Remove it before going online.**
- Budget rule: 0 € until the first restaurant signs (Google Wallet is free; Apple Wallet costs 99 €/year and comes after the first sale).

## Roadmap
**Next**
- Put it online (EU host, HTTPS, public `BASE_URL`, daily backup of `data.db`)
- Google Wallet publishing access (out of demo mode)
- Privacy (RGPD) and terms pages
- Pilot with a first restaurant

**Feature ideas**
- Kitchen screen (orders "en préparation" / "prêt")
- Birthday gift on the card, "bring a friend", Google review request
- End-of-day report (per waiter, cash vs card)
- Several restaurants in one install (needed before the 2nd client)
- Apple Wallet (after the first sale)
