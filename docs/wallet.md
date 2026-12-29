# Wallet

The wallet holds sign-ins, payment cards and addresses. Lukas sees their names and uses them by placeholder. The person at the dashboard sees the values after entering the wallet code.

## What Lukas can do

| Lukas asks | What he gets |
|---|---|
| `wallet` with `aktion=liste` | Id, title, website, user name, session; for cards the last four digits and the expiry date; for addresses the town |
| `wallet` with `aktion=neues_konto` | A card in the chat. The person types a password or lets Lukas have a strong one created. The value goes straight to the wallet, not through the conversation |
| `wallet` with `aktion=benutzername` | Records another user name when the first one was taken |
| `browser_do` with `{{PASSWORT}}`, `{{ADRESSE_ORT}}`, `{{KARTE_NUMMER}}` … | The browser service types the value. Lukas never receives it |

There is no tool that shows a value, changes the code, or changes the website of an entry.

## Where a value may be typed

The browser service checks this while typing, against the page that is really open:

- **Passwords and user names** only over HTTPS, on the website stored with the entry and its subdomains, in the page itself and not in a foreign frame. A password only goes into a password field.
- **Cards** only with `zahlung`: card, shop, final amount and currency. `browser_do` needs an approval for every plan, and the approval shows exactly these details. Card details are typed only on that shop's website, or in the payment provider's frame inside it, and only while the approved amount is visible on the page. The amount is checked again before every later click and Enter. If the page shows another amount, nothing is sent.
- **Values are removed** from page texts before they go back to Lukas. After a password or card was typed, he gets no more screenshots of that session.

The amount check reads the visible page. It stops a changed price or a different shop. It cannot judge whether an honest-looking shop will deliver.

If a security code is missing, or the bank wants a confirmation, Lukas hands the browser to you. "From the wallet" then fills in the field you tapped.

## Storage and code

- Each entry is one AES-256-GCM encrypted value in `lukas_wallet`. The key is `LUKAS_TRESOR_SCHLUESSEL` from the server environment. Without it nothing is stored.
- Titles, websites, user names, the last four digits with the expiry date, and postcode with town are readable in the database, because lists and Lukas need them.
- The wallet code is stored as a scrypt hash. Showing, changing and inserting a value needs it. Five wrong attempts lock it for 15 minutes; parallel attempts count as well. A forgotten code is replaced with the vault key.
- After a correct code, the dashboard keeps the wallet open for two minutes, in memory only.
- Exports contain neither the wallet nor the code. Database backups contain the encrypted values; they are useless without the key, so keep the key separately.
- Deleting an entry needs no code. The account on the website stays.

Anyone with server access can read both the key and the database. The code protects against a dashboard left open and against a stolen dashboard token, not against the server's administrator.

Storing a card's security code is optional and off unless you type one. Card schemes forbid shops to keep it; for your own card in your own installation it is your decision. Without it, you type it yourself at each payment.

## Setup

1. Set `LUKAS_TRESOR_SCHLUESSEL` to a long random passphrase and `LUKAS_BROWSER_URL` for the [browser service](browser-without-vps.md). The VPS adapter cannot check website and amount, so wallet values are not handed to it.
2. Open System → Wallet, choose a wallet code and add entries.

Single secrets under a free name, such as `{{PIN}}` or `{{API_KEY}}`, stay under "More". They are bound to a browser session, not to a website. Prefer a wallet entry for sign-ins.

## Checks

```sh
node artifacts/api-server/scripts/check-wallet.mjs   # needs ADMIN_DATABASE_URL; run from artifacts/api-server
node --test services/browser/test.mjs                 # website, frame, amount and redaction in a real browser
```
