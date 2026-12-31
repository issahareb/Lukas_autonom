# App Store checklist

What App Store Connect asks for, with the answers for this app. Checked against Apple's pages on
2026-12-29: [guidelines](https://developer.apple.com/app-store/review/guidelines/),
[requirements](https://developer.apple.com/news/upcoming-requirements/),
[screenshots](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/).

## Only the account holder can do this

1. Finish the enrolment in the Apple Developer Program and accept the agreements in App Store Connect.
2. *Business → Compliance*: state the trader status for the EU. As a trader, address or P.O. box,
   phone number and email address appear on the product page. Apple checks them, so start early.
3. Create the identifier `digital.hareb.lukas` with *Sign in with Apple* and the app entry *LUKAS –
   AI Agent* (platform iOS, primary language English (U.S.), SKU `LUKAS-IOS-001`). Add German as a
   second language there.
4. *Users and Access → Integrations → App Store Connect API*: create a team key with the role
   *Admin* and store it in this repository under *Settings → Environments → app-store*:
   `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (content of the file) and `APPLE_TEAM_ID`. Admin,
   because Xcode creates the certificate in the cloud, and Apple names only
   [Account Holder and Admin](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/)
   for that. Limit the environment to the branch `main`.
5. Press *Submit for Review*.

Banking and tax forms are only needed for paid apps or purchases, so with accounts and
subscriptions they are, see [below](#before-the-app-gets-accounts).

## App information

| Field | Value |
| --- | --- |
| Name, subtitle, description, keywords | `de-DE/` and `en-US/`, limits checked by `scripts/store-texts.mjs` |
| Screenshots | Artifact `app-store-screenshots` of the workflow *iPhone app*, 1206 × 2622, six per language |
| Bundle ID | `digital.hareb.lukas` |
| Category | Productivity, second: Business |
| Price | Free, no purchases |
| Copyright | 2026 Issa Hareb |
| Support, privacy | `https://hareb.digital/lukas-app`, `https://hareb.digital/lukas-app/datenschutz` |
| Encryption | `ITSAppUsesNonExemptEncryption` is `false`: the app only uses the encryption of iOS |
| Content rights | No third-party content |

## App privacy

The developer collects nothing: no account, no analytics, no crash service, no advertising, no
third-party code. Messages, files and decisions go from the iPhone to the server of the user. The
developer has no access to them. Answer: **Data Not Collected**.

With notifications switched on, the L.U.K.A.S. service keeps the address Apple gave this phone until they are
switched off. That is a *Device ID* for *App Functionality*, not linked to the person, also with a server of one's own.

The rest holds as long as the user runs the server, that is, as long as the build names no hosted Lukas.

## Age rating

The questionnaire has questions about AI chats and content written by users. Answers for this app:

- AI assistant: **yes**. The answers come from models of large providers with their own filters.
- Web access without limits: **no**. Links open in Safari.
- Chat between users, content from other users: **no**.
- Violence, sexual content, gambling, contests, drugs, medical advice: **none**.

App Store Connect calculates the rating from this. Do not choose a lower one.

## Review notes

> L.U.K.A.S. is the companion app for a self-hosted, open-source assistant
> (https://github.com/issahareb/Lukas_autonom). There is no sign-up and no account.
>
> **Test server:** Address: `<address>` · Access code: `<code>`
> Tap "Connect my Lukas", enter both, read the consent screen and tap "Agree and connect".
> The server stays online during the review and contains only invented data.
>
> **Without an account:** "Not now, just look around" on the first screen opens the app right away.
> Where the hosted service takes guests, the first five questions are answered for real, once per
> device. Afterwards the app asks to sign in; this can be closed, and everything stays visible.
> Where it takes none, all functions open with invented data.
>
> **AI (5.1.2(i)):** Before the first message, the app names the AI providers that receive the
> messages and asks for consent. When a provider is added, it asks again.
> **AI content (1.2, 4.7):** Every answer can be reported in the app (thumbs down), to the
> user's server or to us by email. The emergency stop blocks all actions at once.
> **Local network:** only used when the server of the user runs in the home network.
> **Background refresh:** asks the user's server whether approvals are waiting.
> **Camera:** photos for the chat and the QR code of the dashboard.

The test server must be a separate installation with invented data and a spending limit for the
model, never a private Lukas. Fill in address and code only in App Store Connect, not here.

## Before the app gets accounts

The app starts with signing in. Before such a build goes to testers or to the App Store, the following must
be true. Uploads check the host, sign-in, computer plans and IDE of the hosted Lukas before signing, and the host in the archive before upload. For an intentional local build without that check, run the upload script outside GitHub Actions with `LUKAS_PERSONAL_ONLY=1` and no `LUKAS_CLOUD`.

**Set up once**

1. The [hosted service](../../../services/cloud/README.md) runs under an https address of its own, with
   backups and spending limits.
2. *Certificates, Identifiers & Profiles*: *Sign in with Apple* is switched on for the App ID, and a key
   for it exists, with *DeviceCheck* switched on as well for the questions without an account. Google Cloud: an OAuth client of the type iOS for `digital.hareb.lukas`.
3. *Business*: the agreement for paid apps, tax form and bank account. Join the
   [Small Business Program](https://developer.apple.com/app-store/small-business-program/) for 15 %.
4. *Subscriptions*: one group with Max above Pro and the products `digital.hareb.lukas.pro.month`,
   `.pro.year`, `.max.month` and `.max.year`, prices from [plans and prices](../../../docs/cloud-plans.md).
   The first subscriptions are submitted together with a version of the app.
5. The host of the service stands in the project as `LUKAS_CLOUD`. The repository variable of the same name in
   the environment `app-store` replaces it, without `https://`.
6. For *Continue with X*: a project in the [X developer console](https://console.x.com) with OAuth 2.0, type
   *Native App*, the callback `https://<host>/api/cloud/x/callback`, and some credit, because X charges for
   reading who signs in.

**Privacy answers.** Linked to the person, for *App Functionality*, not for tracking: *Name*, *Email
Address*, *User ID*, *Purchase History*, *Photos or Videos*, *Other User Content* and *Other Usage
Data* (what an answer cost, for the limits). Apple's DeviceCheck for guests keeps one mark at Apple and
gives the service no identifier. The address for notifications is a *Device ID*. Of X the service keeps the number of the account and the name. `PrivacyInfo.xcprivacy` gets the same entries. The privacy
page names the operator, the place of storage, the AI providers, the search service and the mail
provider before the first tester signs in.

**Texts.** `with-accounts/` replaces the description, the subtitle and the promotional text.

**Review notes, in addition**

> **Account:** "Continue with email" on the first screen. Address: `<address>`, code: `<how the reviewer
> gets it>`. This account has the plan Pro without a purchase, so that everything is reachable.
> **Without an account:** "Try it without an account" on the first screen, a few questions per device.
> **Invitation codes:** the entry field is switched off on the server for the public version (3.1.1).
> **Subscriptions:** tab *Lukas* → *See all plans*. Price, duration, terms and privacy stand on that
> page. A subscription only raises limits and opens stronger models of our own service.
> **Delete account:** tab *Lukas* → *Delete account*. Everything goes at once, and "Sign in with Apple"
> is revoked.
> **Own server:** still possible, with the test server above.

**On a real iPhone, once:** sign in with Apple, with Google and by email, buy with a sandbox account,
cancel, restore, delete the account.

## Before each submission

- [ ] The workflow *iPhone app* is green, the pictures look right.
- [ ] What the pictures show works for whoever downloads the app. Orders with a browser, videos, a website and
  phone calls need a Lukas on a server of one's own. Phone calls are marked "Premium": with accounts in the app,
  that picture goes into the store only once Pro and Max can really make calls (`docs/cloud-plans.md`).
- [ ] The test server answers and has balance for the model.
- [ ] Privacy page and support page are reachable.
- [ ] Version in `Lukas.xcodeproj` raised. The build number comes from the upload workflow.
- [ ] One full run on a real iPhone: connect, chat with a photo, allow an approval with Face ID,
      emergency stop, disconnect.
