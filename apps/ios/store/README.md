# App Store checklist

What App Store Connect asks for, with the answers for this app. Checked against Apple's pages on
2026-12-29: [guidelines](https://developer.apple.com/app-store/review/guidelines/),
[requirements](https://developer.apple.com/news/upcoming-requirements/),
[screenshots](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/).

## Only the account holder can do this

1. Finish the enrolment in the Apple Developer Program and accept the agreements in App Store Connect.
2. *Business → Compliance*: state the trader status for the EU. As a trader, address or P.O. box,
   phone number and email address appear on the product page. Apple checks them, so start early.
3. Create the identifier `digital.hareb.lukas` and the app entry (platform iOS, main language
   German, SKU `lukas-ios`).
4. *Users and Access → Integrations → App Store Connect API*: create a team key with the role
   *Admin* and store it in this repository under *Settings → Environments → app-store*:
   `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (content of the file) and `APPLE_TEAM_ID`. Admin,
   because Xcode creates the certificate in the cloud, and Apple names only
   [Account Holder and Admin](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/)
   for that. Limit the environment to the branch `main`.
5. Press *Submit for Review*.

Banking and tax forms are only needed for paid apps or purchases. This app is free.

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

This holds as long as the user runs the server. If the developer runs servers for customers, the
developer can access the data. Then the answer must be *User Content*, *Contact Info* and
*Identifiers*, linked to the user, for *App Functionality*, before that offer starts.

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
> **Demo:** "Look around first" on the first screen opens all functions with invented data,
> without a server.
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

## Before each submission

- [ ] The workflow *iPhone app* is green, the pictures look right.
- [ ] The test server answers and has balance for the model.
- [ ] Privacy page and support page are reachable.
- [ ] Version in `Lukas.xcodeproj` raised. The build number comes from the upload workflow.
- [ ] One full run on a real iPhone: connect, chat with a photo, allow an approval with Face ID,
      emergency stop, disconnect.
