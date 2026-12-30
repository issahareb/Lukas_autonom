# App Store checklist

What App Store Connect asks for, with the answers for this app. Checked against Apple's pages on
2026-12-30: [guidelines](https://developer.apple.com/app-store/review/guidelines/),
[requirements](https://developer.apple.com/news/upcoming-requirements/),
[screenshots](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/).

## Only the account holder can do this

1. Finish the enrolment in the Apple Developer Program and accept the agreements in App Store Connect.
2. *Business → Compliance*: state the trader status for the EU. As a trader, address or P.O. box,
   phone number and email address appear on the product page. Apple checks them, so start early.
3. Create the identifier `digital.hareb.lukas` with *Sign in with Apple* and the app entry *LUKAS –
   AI Agent* (platform iOS, primary language English (U.S.), SKU `LUKAS-IOS-001`). Add German as a
   second language there.
4. *Users and Access → Integrations → App Store Connect API*: create a team key with the minimum necessary permissions for the chosen signing process and store it in this repository under *Settings → Environments → app-store*:
   `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (content of the file) and `APPLE_TEAM_ID`. For cloud certificates verify privileges for
   [Account Holder and Admin](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/)
   when using cloud signing. Limit the environment to the branch `main`.
5. Use the matching checklist below. Stop before any submission until owner approval.

## Cloud release

Bundle ID `digital.hareb.lukas`, iPhone, Productivity / Business, free download with optional
in-app subscriptions. Copyright © 2026 Issa Hareb. Use **all** files in `with-accounts/de-DE/`
and `with-accounts/en-US/`. Do not mix in the own-server copy. Provide separate review access to both modes.
Configure the cloud host explicitly. Check the signed archive and Xcode privacy report, including each SDK.
The app declares standard system encryption only. Reassess bundled code, content rights, websites,
AI output, generated files and territory requirements before answering the compliance questions.

### Privacy answers for Cloud

The in-bundle manifest is not a submission to App Store Connect. Enter these answers independently.
The original seven categories plus the additional flows below are linked to the account, used for
App Functionality, never for tracking. The last column indicates additional Product Personalization.
No advertising. Recheck processing by all actual providers, logs, retention and changes to features.

| Data type | Evidence | Personalization |
|---|---|---|
| Name | Profile and form of address • meet.ts, texts.ts | Yes |
| Email Address | Sign-in and account matching • identity.ts | No |
| User ID | Account, identity subject, appAccountToken • db.ts, Shop.swift | No |
| Purchase History | Product, term, revocation, original ID • apple-store.ts | No |
| Photos or Videos | Images in chats • files.ts, app.ts | No |
| Other User Content | PDFs, texts, memories, jobs and working files • files.ts, jobs.ts, chat.ts | Yes |
| Other Usage Data | Usage, model, tokens and cost • plans.ts, db.ts | No |
| Emails or Text Messages | Stored messages and context • chat.ts, db.ts | Yes |
| Other Data Types | Optional birthday and profile in model context • meet.ts, texts.ts | Yes |
| Product Interaction | Ratings and job read state • app.ts, jobs.ts | No |
| Search History | Search arguments in messages.steps • chat.ts, tools.ts | No |
| Customer Support | Answer reports and optional notes • MessageView.swift, app.ts | No |

Treat the message, support and search categories as a conservative assessment. Reconcile with the
actual review of reports and stored queries. Add Analytics if feedback is used for product analysis.
Confirm any off-device audio retention, DeviceCheck, IP logs, external URL history, file metadata
and provider processing before finalizing. Local Face ID yields no biometric template to the app.

### Deployment and subscriptions

1. The [hosted service](../../../services/cloud/README.md) runs under an https address of its own, with
   backups and spending limits.
2. *Certificates, Identifiers & Profiles*: *Sign in with Apple* is switched on for the App ID, and a key
   for it exists, with *DeviceCheck* switched on as well for the questions without an account. Google Cloud: an OAuth client of the type iOS for `digital.hareb.lukas`.
3. *Business*: the agreement for paid apps, tax form and bank account. Join the
   [Small Business Program](https://developer.apple.com/app-store/small-business-program/) for 15 %.
4. *Subscriptions*: one group with Max above Pro and the products `digital.hareb.lukas.pro.month`,
   `.pro.year`, `.max.month` and `.max.year`, prices from [plans and prices](../../../docs/cloud-plans.md).
   The first subscriptions are submitted together with a version of the app.
5. Repository variable `LUKAS_CLOUD` in the environment `app-store`: the host, without `https://`.


Require `LUKAS_CLOUD_STORE=1` on the public backend. Do not configure owners. Verify disabled redemption
and clear any test invitations on an isolated fresh production database. Use Apple offer codes for promotions.
Validate Apple alongside Google, mail delivery, DeviceCheck if enabled, StoreKit sandbox, renewals, refunds,
restore, deletion including Apple authorization revocation and asynchronous computer cleanup.
Use App Store Server Notifications V2 at `/api/cloud/apple/notifications`. Check first subscriptions with the build.
Supply private reviewer credentials and an independent route to the email code, with synthetic accounts only.
Provide a second disposable account for deletion and a separate own-server test installation. No secrets here.

### Review

Use large iPhone screenshots (1320 × 2868). Generate the localized cloud views per
`scripts/store-pictures.mjs`, inspect every file, exclude mock prices and any private data.
Check age-rating questions for AI, remote browsing, links and web content. Verify moderation, reporting,
age controls, content rights, external AI permission and revocation. Test with permissions denied.
Verify both public help and policy pages describe both modes and effective retention/processor details.
Check the version against the live listing, SDK, signing and DSA trader details. See Apple links above.

## Own-server-only build

With an empty LUKAS_CLOUD, Xcode uses `self-hosted/PrivacyInfo.xcprivacy` and the base texts.
Do not answer Data Not Collected automatically. Verify third-party retention including real-time audio
and voluntary reports. If the same listing supports Cloud, its privacy answers must cover Cloud too.
Do not reuse own-server demo screenshots for the cloud listing.

## Local verification only

From the repository root, `python3 apps/ios/scripts/check-store.py` checks both profiles.
`node apps/ios/scripts/store-texts.mjs` requires all fields in both cloud locales.
Build the service with `node services/cloud/build.mjs`, then use
`node apps/ios/scripts/live-check.mjs --cloud --store -- node apps/ios/scripts/check-store-service.mjs`
for disposable local end-to-end checks with simulated model and mail.
On a Mac after building the simulator target, capture the isolated Store fixture via
`node apps/ios/scripts/live-check.mjs --cloud --store -- bash apps/ios/scripts/ui-tests.sh media de 0 StoreMediaTests`.
Then run `node apps/ios/scripts/store-pictures.mjs build/pictures build/store` with Playwright Chromium installed.
Use a fresh output directory for each run. Keep developer proofs out of the listing.
