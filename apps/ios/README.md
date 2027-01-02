# L.U.K.A.S. for iPhone

A native app for Lukas: chat, approvals, notifications and the emergency stop, without tracking.
There are two ways in:

- **Your own server.** The app talks only to it. No account, nobody else in between.
- **An account**, if the build names a [hosted Lukas](../../services/cloud/README.md): sign in with
  Apple, Google or an email address and start. Free, or a subscription through the App Store.

A demo with invented data works without either.

| Folder | What it is |
| --- | --- |
| `Lukas/` | The app in SwiftUI, iOS 17 and newer, iPhone only |
| `LukasKit/` | Everything except the views: the connection to the server, the chat, the demo. Builds and tests on Linux too |
| `LukasUITests/` | Walks through the demo, a connection to a real server and an account from sign-in to deletion |
| `store/` | Texts, privacy answers and the checklist for the App Store |

## Settings on the iPhone

Search by category or by a setting such as Face ID, API key or colour. Search stays on the device.
The app shows available categories for the current connection and account. A new connection clears the navigation stack and any open profile drafts.

| Category | Controls |
| --- | --- |
| Profile | Name, sign-in and subscription in Cloud. A personal server also supports About me, company and website. Only changed fields are submitted on Save. |
| Lukas | Model and thinking depth where available, reply suggestions, reading speed, memory, skills, agents, usage and emergency stop. |
| Notifications | iOS status, approvals and inbox on Personal, completed jobs on eligible Cloud accounts, reply alerts, optional recurring skills and email. |
| Personalization | System, light or dark appearance, colour and icon, local weather, app language and supported workspace interests. |
| Connections | Personal server, plugins, mailbox, phone and provider keys where available. |
| Security | App lock and additional authentication for sensitive Personal approvals. |
| Privacy & data | Recipients, privacy policy, Cloud AI permission, research, export and deletion, or reset the Personal voice consent. |
| Files & storage | Cloud usage, managed files and personal archive where available. |
| Administration | Restricted to accounts with operator or grant permissions. Each action retains its own role check. |
| Help & about | Support, version, source, diagnostics and startup timings. |

Appearance follows iOS by default. Local speech uses its standard rate and reply suggestions are visible by default. A suggestion only fills a draft. Location, microphone, screen sharing, newsletter, product research and recurring skills retain their own consent flows. Sensitive Personal actions still require device authentication by default. The optional app lock and local diagnostics start off.

## Import memories during setup

After you confirm a selection and the Cloud saves it, Lukas asks whether you want to bring over memories from another AI. Choose another AI for a fresh preview, or continue to finish setup. You can repeat this after each import. The setup draft remembers which question to show without retaining the pasted answer or the preview.

## Import memories after setup

Open **Settings → Lukas → Import memories** (**Einstellungen → Lukas → Erinnerungen importieren**).
Choose ChatGPT, Claude, Gemini or another AI. Copy the question, send it in the other app,
then paste its answer or open files: text, Markdown, JSON or PDF, several at once, 20 MB together.
Up to 10,000 entries fit in one go. A long paragraph is divided at the ends of its sentences
(300 UTF-16 units per entry), and the name of a project in a small heading comes along.
The preview runs on the phone without a model call. No entries are selected initially.
Remove secrets and instructions before saving. Later conversations can share saved entries
with the selected model.

The connected server receives only the selected lines, 400 at a time, and, on a personal server, the source label.
What Lukas knows already is skipped, so a broken import can simply be repeated.
The introduction, profile and existing conversations stay as they are.

## Build

Open `Lukas.xcodeproj` in Xcode 27 or newer, choose your team under *Signing & Capabilities*
and run. For a device you need your own bundle identifier.

The app still supports iOS 17. CI and TestFlight use the standard
[GitHub Xcode 27 image](https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md).
The stable version is set in `scripts/ci-xcode.sh`. Update it together with the installed simulator
runtime when the image changes. The default UI test device is iPhone 18 Pro. Set `LUKAS_SIMULATOR`
to a device name or UUID in the matching runtime to use a different local simulator.
Both the archive and the exported IPA must pass the SDK check for the app and both extensions.

Without a Mac you can test the core:

```sh
swift test --package-path apps/ios/LukasKit
npm run build && node apps/ios/scripts/live-check.mjs   # against a real server with a simulated model
node services/cloud/build.mjs && node apps/ios/scripts/live-check.mjs --cloud   # the same with an account
```

`.github/workflows/ios.yml` builds the app on a Mac for every pull request and runs the UI tests
in German and English, light and dark. `scripts/plan-walks.mjs` picks the ones a change needs: tests that have not
passed yet, that failed last time, or whose files have changed since. Started by hand, the workflow runs all of them
and keeps a picture of every screen. Four hosted views per language become App
Store screenshots with a headline (`scripts/store-pictures.mjs`, artifact `app-store-screenshots`).

His colour can be chosen. `LukasKit/Sources/LukasKit/Accent.swift` calculates every shade from it and does the same
sums as the dashboard (`artifacts/lukas-ui/src/lib/accent.ts`); both are held to one list of results.

The head is a 3D model. `node apps/ios/scripts/head.mjs` builds it from the face of the dashboard,
together with its still pictures. `--preview <folder>` only draws it. The app icon is the logo
from `docs/assets/logo`; `node apps/ios/scripts/icon.mjs` draws it for the light, dark and tinted home screen and for the dashboard.

## Connect

In the dashboard open *Settings → iPhone app* and scan the code, or type in the address and
the access code (`LUKAS_API_TOKEN`). Outside a private network the app accepts only `https`.

## Talking

The window for talking uses the same connection as the dashboard, `gpt-live-1` with the OpenAI key of your
server, at list price 0.05 USD a minute. `Lukas/Voice/Voice.html` holds the WebRTC part, because WebKit already
has it: no further library in the app. An account has no voice yet, see [plans and prices](../../docs/cloud-plans.md).

## Accounts

The app starts with signing in: Apple, Google, X or e-mail. A server of one's own is a small link below, and
in the settings under *Advanced* together with API keys of one's own.

The build setting `LUKAS_CLOUD` holds the host of the hosted Lukas. For your own service, change it in the
project, or set the repository variable of the same name for the upload workflow. Left empty, the app offers
the demo and servers of one's own only. A debug build also takes `-LukasCloud http://127.0.0.1:8080`, or
`-LukasCloud off`.

What the app offers comes from that server: which ways to sign in it has set up, and which plans.
Prices come from the App Store. The app opens nothing by itself, the server checks Apple's signature
under every purchase.

## What the app keeps and sends

- The access code is stored in the keychain of this iPhone, not in backups and not in iCloud.
- Address, settings and the names of the AI providers you agreed to are stored in the app.
- Files from conversations are kept temporarily and removed with the next start.
- Photos from the library and the camera are sent as a new JPEG without place, time and camera when still images are selected.
  Files you pick under *Files* and moving images with a server of one's own can retain metadata.
- Requests go only to the server you chose. Account data goes to the hosted service and its approved processors. Signing in with Google or X also asks them. Which AI providers the server uses is shown before the first
  message. When one is added, the app asks again.
- While you talk with Lukas, the sound goes directly between the phone and the voice service of your server
  (WebRTC). The app records nothing. The conversation ends when you close the window or leave the app.
- Opening Settings never requests notification permission. In **Settings → Notifications** you can allow
  notifications or jump to iOS to change delivery. With permission, supported activity alerts start automatically.
  Muting activity persists on this device. Existing saved choices from a connected session are retained,
  including ambiguous legacy off values. Signing out clears the registration without creating a new opt-out.
  Recurring skills still require a separate choice for each account. Email requires confirmation by mail.
- For instant delivery, Apple gives the phone an address and the L.U.K.A.S. service keeps it with a ticket.
  Your server uses the ticket for alerts. Reply alerts apply to work in progress when leaving the app.
  Switching them off prevents new follow requests. An already requested alert may still arrive. For approvals the relay and Apple receive a fixed action category, request number and fingerprint.
  Recipients, arguments and messages stay off the relay.
  Switching notifications off or signing out removes the registration.
- Hold an approval notification to approve once or decline. After unlocking, the app fetches the request
  from the connected Personal server and checks its fingerprint and expiry. Sensitive or unfamiliar actions
  open the full card before approval. Session grants are never available from a notification.
- If instant delivery is unavailable, iOS schedules periodic checks. Older servers without a request reference
  open the inbox for manual review.
- *Start the route* opens Apple Maps or Google Maps with the destination.

## Diagnose a problem on your iPhone

Open **Settings → Help & about → Diagnostics** and turn on **Record app steps** before reproducing a problem. The list shows up to 60 technical events with elapsed seconds. For example, an upload can start and fail before a request is sent. Leaving a conversation is recorded separately from a stop request. Neither event confirms cancellation on the server.

The journal starts off. It stays in memory during the session and contains no messages, screen recordings, user identifiers, URLs or file names. You can inspect the complete technical report before sharing it with a recipient of your choice. There is no automatic upload or external analytics SDK. Clear the steps, turn off recording or sign out to erase them.

**Einstellungen → Hilfe & Info → Diagnose** öffnet das freiwillige Protokoll. Schalte **App-Abläufe protokollieren** ein und wiederhole den fehlerhaften Vorgang. Unter **Bericht prüfen** siehst du vor dem Teilen den vollständigen Inhalt. Das Protokoll enthält höchstens 60 technische Ereignisse mit relativen Zeitangaben. Beim Ausschalten, beim Abmelden und beim Beenden der App wird es gelöscht.

### App Store feedback

After three newly confirmed replies in an active session the app can ask StoreKit for a rating at a quiet moment. This uses no votes, message content or diagnostic history. Only the version and date of an attempt persist locally to limit prompts to once per version and at least 120 days apart. iOS controls display. TestFlight does not present the App Store review request. Help and contact remain available to everyone in Settings.

## Languages

Texts stand next to each other in the code: `t("English", "Deutsch")`. Names of tools come from
the dashboard: `node apps/ios/scripts/labels.mjs` writes them, `--check` compares them.

## License

[AGPL-3.0](../../LICENSE), like the server. The copyright holder publishes the app in the App
Store. Whoever distributes a changed version there needs to look at the App Store terms and the
license together.
