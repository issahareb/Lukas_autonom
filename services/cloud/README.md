# Lukas with an account

The personal Lukas is a server of its own: one person, one address, one access code. This service is
the other way in. A person signs in with Apple, Google, X or an e-mail address in the
[iPhone app](../../apps/ios/README.md) and starts. The operator runs one server for everybody.

It is a separate, much smaller program. It shares the model layer, the safety rules for reading web
pages and the app's language with the personal Lukas, and nothing else: no database, no phone, no
calendar. What it can do is talk, read pictures and documents, look things up on the web, remember what
somebody wants remembered and, in the paid plans, work on a computer of its own.

| | Free | Pro | Max |
| --- | --- | --- | --- |
| Models | Own servers and one small hosted model | Chosen for each task, premium models for demanding ones | Same as Pro |
| Use | A small share per day and week, about 26 to 60 questions a week | A month of 13 times Free, without locks by the hour or the week | A month of 26 times Free, the same way |
| Web searches | Part of the share | 300 a month | 500 a month |
| Files | 50 MB | 1 GB | 5 GB |
| Jobs at fixed times | none | 10 | 25 |
| A computer of its own | no | yes | yes |

Free says so when a task is too demanding for it: before the answer, once, in one sentence, with what
Pro would change. It still answers. How the numbers come about is explained in
[plans and prices](../../docs/cloud-plans.md).

## Projects, workflows and the skill marketplace

The [German operator guide](WORKSPACE.de.md) covers moderation, sharing, optional learning and net revenue accounting. Paid skill purchases, background model use and pricing experiments default to off. Existing subscriptions remain separate.

## Getting to know each other

After the first sign-in the app asks a few questions. Only the name is needed. The birthday, whether Lukas
is for private use or for a company, its website and what another AI app already knew are up to the person.
Lukas reads the website and takes the other answer apart into single sentences, but **nothing of either is
kept before the person has seen the list and removed what is wrong.** Lines that look like a password, a
key or a card number are left out.

### Long-term memory

There is no per-account fact count limit. Storage, request sizes and rate limits still apply.
The phone previews 10,000 entries at a time and sends the reviewed selection in small batches.
GET /api/cloud/facts?limit=100&before=<last-id> returns older rows (omit before on page one).
Omitting both parameters preserves the full-array response for older clients. The export still
includes every saved fact, without the derived search data.

The hosted image runs a CPU encoder locally, using the [quantized multilingual MiniLM model](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/tree/2c4055b12046f11709e9df2c122e59ffbdc2f900)
([source model](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2)).
Only image construction needs model downloads. No external embedding calls or provider keys are
involved. Inference costs CPU and RAM. A single worker per replica sleeps between requests and exits
after three idle minutes. Without the image, on timeout or under load, indexed word and synonym
search still work. New facts have immediate word search. An advisory lock limits backfill to one
batch of up to eight facts across replicas at a time, with a pause between batches. During backfill
older facts may still lack semantic matches and style settings.

Each fact stores a 384-bit sign vector (48 bytes of payload plus PostgreSQL and index overhead).
The lookup uses Hamming distance in a recent window and 32 indexed bands over the whole account.
This is approximate retrieval and can miss matches. Word matches, similarity, explicit preferences,
constraints and recency influence selection. The same row holds the search data, so deletion and
account transfers also cover derived data. A text change invalidates its vector and style keys.
Change the signature version and re-index before switching encoder weights or pooling.

The fact text allowance per answer is estimated using the existing token estimator. It shrinks as
history grows and varies with the request. Upper bounds are 512 in reserve, 1,024 for background work,
1,536 on Free and 4,096 otherwise. The initial selection gets 62%. Unused space carries over to
search_memory and is shared by helpers. Instructions, the short style summary, conversation,
attachments, and repeated model calls are accounted for separately by the regular cost controls.

#### Rollout

The first cloud startup widens the global serial id to bigint and creates indexes.
Plan for a table rewrite, locks and temporary disk usage on populated databases. No pgvector
extension or separate service is required. Existing rows and ids are retained, including any old
duplicates. For rollback keep the widened id and indexes. Reverting the application restores the
old write limit and full reads. Never truncate an archive to roll back.

## Own API keys

Whoever has a key of OpenAI or Anthropic can enter it in the settings of the app. From then on Lukas answers
over it: the person pays the provider, and the plan no longer limits what the models cost. How
many answers and jobs run at the same time, web searches, files and the computer stay with the plan, because the
operator pays for those. The key saved last is the one in use, and Lukas chooses a small, a usual or a strong
model of that provider for each task.

The service asks the provider for its list of models before it keeps a key, which is free. The key is encrypted
with AES-256-GCM and never sent back; the app shows its last four characters. It goes only to its own provider,
never into logs or the export, and is deleted with the account.

## Work at fixed times

The operator switches this on with `LUKAS_CLOUD_JOBS=on`.

In Pro and Max, somebody can write "Look for news about my industry every morning at seven". Lukas plans the
job, runs it on the server while the app is closed and puts the result into a conversation of its own. The
app shows all jobs above the memories, with new results, and deletes them with one tap.

- A job runs at most once a day, and it can only search, read and remember. It has no computer and forgets nothing.
- **One appointment, one result.** The database takes each appointment of a job once. Whoever works on it holds
  it under a number of its own, also with several instances of the service, and a late result is thrown away.
  The result and the next appointment are kept together or not at all.
- What the service slept through is made up for within six hours. After that it is left out, and the app says so.
  An hour that the clock skips runs at the next one, an hour that comes twice runs once.
- Jobs may use at most 3 USD of the month in Pro and 6 USD in Max. When that is gone, they pause and say so;
  questions go on. All instances together do four jobs at a time.
- Jobs that were planned before these rules rest until their owner switches each of them on in the app.
- The small model does the work, a stronger one only when the task is demanding.
- After a failure Lukas tries twice more. A job whose last 14 results nobody opened pauses until somebody looks.
- The emergency stop holds jobs too, in every instance, up to the moment before a result is kept. A web page cannot plan or delete one.

With [notifications](#notifications) the phone hears of a result at once. Without them the app asks now and then,
and iOS decides when, so it can come later than the result.

## A computer for every account

In Pro and Max, Lukas has an isolated Linux machine for each account, a
[Railway Sandbox](https://docs.railway.com/sandboxes). He writes programs there and runs them, tests a trading
strategy with old prices, evaluates a table, and creates Excel, Word, PDF and picture files. Finished files
arrive below his answer. The machine starts when he needs it. After three minutes without work its disk is
kept and the machine ends, so the next conversation finds the same files.

- **What the model writes has no network.** Commands run as an ordinary user in a network that leads nowhere,
  with no way to more rights, for four minutes at most, and nothing keeps running afterwards. A web page can
  therefore not talk Lukas into sending anything away. This service fetches files from the web, under the same
  rule as pages: only addresses that really appeared.
- Packages come from PyPI, npm and Ubuntu by name. For PyPI and npm no code of the package runs while it is
  installed; one that would have to be built first is refused.
- Every account has its own machine. It reaches neither the database nor another machine.
- What the machine costs is measured and counts against the plan ([prices](../../docs/cloud-plans.md)).
- In the app, a person can empty the computer. Deleting the account deletes it too, also at Railway, and so do
  180 days without use.
- He has no browser of his own there yet, and cannot sign in anywhere.

To switch it on, create a **separate** Railway project with an empty environment, so that nothing else is within
reach of its token. Create a project token for that environment and set `LUKAS_CLOUD_COMPUTER_TOKEN` and
`LUKAS_CLOUD_COMPUTER_ENVIRONMENT`. Railway bills the machines by use; its Pro plan allows 100 at the same time.

### iPhone workspace

Open **+ → Workspace** or type `/ide`. The editor, static preview and Files import/export work on the phone.
Drafts stay in memory during the session. A change of account clears them. Choosing a standalone editor
request opens that local workspace. It does not confirm a Windows app launch.

The optional cloud console requires `LUKAS_CLOUD_IDE=on` **and** both computer variables. Use a project
token limited to the empty computer environment. Keep it out of the app, GitHub, logs and chat. If Apple
DeviceCheck is not configured, set `LUKAS_CLOUD_GUEST_QUESTIONS=0`. Configure a sign-in method first.

#### Computers for invited accounts and temporary access

Redeeming a Pro or Max invitation or receiving a verified temporary upgrade
makes the account eligible for its own disk. The account ID comes from the
session. Reopening the workspace uses the same disk even after a plan change.
Expiry or revocation blocks new commands. The retention and deletion rules
above still apply.

The [operator computer budget](COMMUNITY.md#operator-computer-budget) covers
these accounts even before the first subscription. The IDE can run a program
without a model call. Chat, search and other paid services still need their
own available budget.

#### Railway service settings

Configure the hosted service directly in [Railway service settings](https://docs.railway.com/deployments/monorepo#deploying-a-shared-monorepo)
before connecting the repository. New services cannot use the [legacy Config as Code](https://docs.railway.com/config-as-code/) option.
The root railway.json targets Personal and runs its database migrations. Keep it out of Cloud.

| Service setting | Value |
| --- | --- |
| Root directory | Repository root |
| Builder and Dockerfile path | Dockerfile, `services/cloud/Dockerfile` |
| Custom build and pre-deploy commands | Both unset |
| Custom start command | `node services/cloud/dist/server.mjs` |
| Health check | `/api/healthz` |

Confirm the project, environment, service and dedicated Cloud database separately. To check a redacted
Railway MCP get-service-config result, pass its structured JSON to
`node services/cloud/check-railway.mjs` on standard input. It checks startup settings only.
It does not authorize or apply pending variables. Check the entire deployment preview for unrelated
changes. After deployment verify both `/api/healthz` and the service name `lukas-cloud` at
`/api/cloud`. The health check alone cannot distinguish the two servers.

#### Account isolation

After sign-in the server derives the account from the session and checks eligibility and budget before each
operation. A Pro or Max invitation follows the same checks. No machine is created at sign-in. A confirmed
operation starts or resumes the account's Linux machine. The console lists the work folder and runs Python or
JavaScript with no external network for up to 30 seconds. Runs can change files on this machine. A save creates
a new file in the work folder, never overwriting an existing name. Reads accept regular UTF-8 files up to
64 KiB. No arbitrary host shell, GUI or Windows desktop is provided. If a response is lost, check the files
before resubmitting. Request IDs are retained for at least 24 hours to reject replay.

Run `LUKAS_CLOUD=your.host node apps/ios/scripts/check-computers.mjs` before the hosted iPhone release.
This reads health and plan information only. Separately verify actual provisioning, stop, account isolation
and recovery with approved test accounts before rollout. These operations incur Railway usage.

### PDF reports and checked text changes

On accounts with an available computer, the model composes each PDF from the brief.
The renderer accepts page dimensions and individually positioned text, tables, rectangles
and ellipses with stable IDs. Draw backgrounds first. Western European text must fit.
The server stores the plan with the attachment and counts it against account storage.
For a follow-up, inspect the chosen page with `computer_pdf_inspect` and give
`computer_pdf_revise` the source, a new filename and only the changed properties,
for example `[{"id":"venue","anchor":"bottom-left","margin":32,"color":"#105247"}]`.
Only committed files in the same account and chat qualify. For unchanged attachments,
refer to the existing file. Inspection reads the plan without fetching the PDF bytes.
Revisions compare properties before starting the computer, including resolved anchors,
default styles, table rows and case-insensitive RGB colors. Empty or redundant changes
produce no new file. Batch related changes in one call. A real revision still renders
a complete copy and checks all pages. The offline worker compares
rendered pages at 1,200 pixels and rejects changes outside the original and new boxes
(with two pixels of tolerance). This checks the affected area, not aesthetic quality.
The original file remains available. Downloading and re-uploading loses the internal plan.

For an imported PDF with a small correction, give `computer_pdf_edit` the exact filename in this chat, page number
(starting at 1), original phrase, replacement and a new filename. It works on a copy of the
stored attachment. It compares word positions on the target page and renders every page
at 1,200 pixels on the long edge. Differences outside the phrase fail the check. The original
remains available. PDF creation and editing tools deliver directly and use the normal time and storage budgets.

This path supports up to 150 pages and a single, unique, visible text run in a supported
WinAnsi font that fits the existing space. Scans, forms, protected files, ambiguous matches
and changes that need reflow require a different approach. Visual comparison cannot certify
hidden content, metadata or accessibility. Never use this for secure redaction.

## Invitations

Accounts named in `LUKAS_CLOUD_OWNERS` can invite people in the app. A code opens a new, empty Lukas with
Pro for 30 days; nothing of the owner's is visible there. Codes cannot be collected: each has 100 random
bits, only its digest is stored, the owner sees it once, it works once and for two weeks at most, tries are
limited, and every wrong code gets the same answer. The owner can end an invitation at any time.

Whoever came by invitation can add Apple, Google or an e-mail address later and keeps everything. Without
that, the account exists only on that phone.

## Notifications

A phone that wants notifications registers here and gets a ticket. The service tells it when a job is done or when
an answer is there that somebody closed the app on. It also rings for every Lukas that runs somewhere else, because
Apple takes notifications only from whoever holds the key of the app.

- Whoever holds a ticket can ring this one phone, at most 60 times an hour. The service keeps only its digest.
- This service supplies all display text. A Personal server can send an allowlisted action kind, request
  number and opaque fingerprint. The iPhone must fetch the pending request directly from its authenticated
  server before any decision. The relay cannot approve actions. Legacy notifications open the inbox.
- It uses the Apple key above, with *Apple Push Notifications service* switched on for it. At the start it asks Apple whether the
  key is good for that. If not, it says so in the log, offers no notifications, and the app keeps looking from time to time.
- A phone that has not come by for 90 days is forgotten, and at once when Apple says that the app is gone.

## Without an account

With `LUKAS_CLOUD_GUEST_QUESTIONS` people can ask a few questions before they sign in. Apple's
[DeviceCheck](https://developer.apple.com/documentation/devicecheck) keeps one mark per device, "has had the
questions". It survives a deleted app and says nothing about the person. Whoever signs in afterwards goes on in
the same conversation. All guests together use at most half of the daily amount of the Free plan. An account
without a sign-in and without a session is deleted, because nobody can come back to it.

## Learning from a finished task

An identified account can request a private skill preview for the most recent answer. The model judges success and novelty from the meaning of the conversation, corrections and tool outcomes, without a task catalogue, praise list or retry threshold. It must identify evidence in this task and describe the new lesson. Missing or invalid references, an unresolved negative rating on the target, stale previews and malformed decisions fail closed. These checks cannot prove the model interpreted the evidence correctly.

The caller chooses automatic or manual review. Both use a separate metered model request without tools. Identical concurrent requests share a reservation for two minutes. Negative results are cached for a day with a manual retry option. A changed history or rating invalidates the cache. Drafts are valid for 30 minutes. Expired records are swept hourly. The context includes the conversation up to the accepted answer, corrections, ordered tool outcomes, selected settings and redacted excerpts of errors. No raw tool calls, attachments or authorizations are replayed. Filtering cannot guarantee anonymity. Over 500 messages or 64,000 serialized characters the server refuses the task. The workflow output is limited to 2,000 tokens.

For interactive requests a tool-free selector compares a bounded private catalogue with the current and previous request. It can abstain. A valid index is resolved back to the same account and checked for deletion and import permissions before use. The selector has an 80-token output budget and a 3.5-second model timeout. Above 100 candidates or 48,000 serialized characters, use an explicit first line of `/skill Title`. The selectors also assist revisions. Use `ohne Skill` or `without skill` to skip. Scheduled jobs and saving mode omit these hints. Model calls use the existing allowance in production. No weights or tool permissions change.

Saving needs an authenticated confirmation tied to that preview. A revision checks the previous version and revokes existing links. Link and public sharing each need their own confirmation after checking the projected title and steps. Public discovery lists up to 100 templates. Imported copies are independent, private and manual by default. An owner can opt a single copy into automatic matching or withdraw that permission. Deleting a conversation removes linked use records. Saved skills survive independently. Account deletion removes the owner's records. Positive feedback counts are private, deduplicated per reply and reversible. They show correlation with a supplied hint, not proof of causal impact. Add abuse reporting and moderation before enabling public distribution in a release.

## Hosting

For the open self-hosted application, see the [installation guide](../../README.md). To request managed hosting, contact [Hareb Digital](https://hareb.digital/). Existing licenses and notices stay in place. This service exposes an HTTP API and does not require the commercial client's source or signing material.

## News by e-mail

Somebody who likes Lukas may also want to hear from him: once a month at most, with ideas, news and offers.
Nobody gets anything without two yeses.

1. **Lukas asks when he has just been useful:** after a thumbs up, or after three answers from the second day on.
   The card says what comes and how often, both buttons weigh the same, and it can simply be closed. Then he asks
   once more after 30 days and never again. After a no he does not ask at all. The switch in the settings stays.
2. **The mailbox has the last word.** A letter without any advertising asks for a confirmation. Opening its link is
   not enough, because mail programs open links on their own. The button on the page counts.
3. **The proof lies with the account:** the exact words of the question, both moments, and the end. It is part of the
   export and is deleted with the account.
4. **The way out is one tap,** without signing in: a link in every letter, the unsubscribe button of the mail program
   ([RFC 8058](https://www.rfc-editor.org/rfc/rfc8058)), and the switch in the app.

An owner writes the letters in the app under *Settings → E-mails to everybody*, in German and, if they like, in
English. A letter goes out only after the owner has sent it to their own mailbox, and a change needs a new test. Nobody
gets the same letter twice, also when the service restarts in between. The letters have no pictures, count no
openings and do not follow links.

With [Resend](https://resend.com/docs/api-reference/emails/send-email), verify your domain there, create a key that may only send, and set:

```sh
LUKAS_CLOUD_RESEND_KEY=<key>
LUKAS_CLOUD_MAIL_FROM="L.U.K.A.S. <code@example.com>"
LUKAS_CLOUD_NEWS_FROM="L.U.K.A.S. <post@news.example.com>"
LUKAS_CLOUD_NEWS_IMPRINT="Name\nAddress\nE-mail"
LUKAS_CLOUD_ADDRESS=https://lukas.example.com
```

A subdomain of its own for the news keeps the sign-in codes out of trouble if somebody marks a letter as spam. Any
other mail service works over SMTP, but some hosts close those ports: at Railway they are open
[from the Pro plan on](https://docs.railway.com/networking/outbound-networking#email-delivery). Resend is reached over HTTPS
and works everywhere. Whether the wording fits your country is for you to check, and the
imprint has to be yours.

## What it stores

An account, the answers to the first questions, its conversations, files and jobs, what the person asked Lukas to remember, whether they want news by e-mail, and what each model
call cost. In the paid plans also the disk of its computer, which lies at Railway. Sessions and codes are stored as digests only. In the app a person can read and delete the
memories, export account data as JSON and delete the account. The export does not contain the computer; files
from it are listed there once Lukas has handed them over. Deleting removes active account content, and the disk at
Railway follows within a minute, or as soon as Railway answers again.
Records left without a direct account link include the cost of past calls and Apple's purchase number, so that a running
subscription can be restored.

## Run it

You need PostgreSQL 15 or newer and at least one way to sign in. The service creates its tables in a
schema of its own, `cloud`, so it can share a database server.

```sh
docker build -f services/cloud/Dockerfile -t lukas-cloud .
docker run --env-file cloud.env -p 8080:8080 lukas-cloud
```

Put HTTPS in front of it. Behind a proxy, the service takes the visitor's address from `X-Real-IP`, and
the proxy must set that header itself. `GET /api/healthz` answers as soon as the database does.

| Variable | Needed | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL |
| `LUKAS_CLOUD_APP` | yes | Bundle ID of the app, for example `digital.hareb.lukas`. Sign-ins and purchases of other apps are refused |
| `LUKAS_CLOUD_APPLE_TEAM`, `LUKAS_CLOUD_APPLE_KEY_ID`, `LUKAS_CLOUD_APPLE_KEY` | one way to sign in | Sign in with Apple: team ID, key ID and the whole `.p8` file. The key also ends the sign-in at Apple when an account is deleted, which Apple requires |
| `LUKAS_CLOUD_GOOGLE_CLIENT` | one way to sign in | OAuth client of the type "iOS" |
| `LUKAS_CLOUD_X_CLIENT`, `LUKAS_CLOUD_X_SECRET` | one way to sign in | OAuth 2.0 client at X. A "native app" has no secret. Needs `LUKAS_CLOUD_ADDRESS`; at X, enter `<address>/api/cloud/x/callback` as the callback |
| `LUKAS_CLOUD_SECRET` | no | 32 random bytes in base64 (`openssl rand -base64 32`). With it, accounts can bring [their own API keys](#own-api-keys). Losing it makes the stored keys unreadable |
| `LUKAS_CLOUD_ADDRESS` | for X and news | The public HTTPS address of this service |
| `LUKAS_CLOUD_MAIL_FROM` and `LUKAS_CLOUD_RESEND_KEY` or `LUKAS_CLOUD_SMTP_URL` | one way to sign in | Sends the six-digit codes, with a key of [Resend](https://resend.com) or over SMTP: `smtps://user:password@host` or `smtp://` with STARTTLS |
| `LUKAS_CLOUD_NEWS_FROM`, `LUKAS_CLOUD_NEWS_IMPRINT` | no | [News by e-mail](#news-by-e-mail): the sender, and who is responsible (`\n` starts a new line). Both or none. Needs the address and the mail settings above |
| `AI_INTEGRATIONS_OPENAI_API_KEY` | for hosted models | Key of the model provider. Give it a spending limit there as well |
| `LUKAS_FAST_SERVERS`, `LUKAS_FAST_SERVER_KEYS` | no | [Own model servers](../../docs/local-models.md). They answer everyday questions of the Free plan first |
| `LUKAS_CLOUD_FREE_MODEL` | no | Hosted Free models in priority order. Defaults to `anthropic:claude-haiku-5-5` when only the Anthropic key is present, otherwise `openai:gpt-6-luna` |
| `LUKAS_CLOUD_FREE_DAILY_USD` | no | What all free accounts together may cost a day, `0.5`. Then own servers go on alone |
| `LUKAS_CLOUD_GRANTS` | no | Accounts with a plan nobody pays for: `name@example.com=pro` |
| `LUKAS_CLOUD_JOBS` | no | `on` switches work at fixed times on. Off by default |
| `LUKAS_CLOUD_OWNERS` | no | E-mail addresses that may invite others: `name@example.com`. They count only once a code or a sign-in has proven them |
| `LUKAS_CLOUD_INVITE_USD` | no | What one new invitation may cost, for example `20`. Without it, the share of the plan for its days |
| `LUKAS_CLOUD_INVITES_USD` | no | What all invitations of 31 days may cost together, for example `100`. A code that would go over it is refused |
| `LUKAS_CLOUD_GUEST_QUESTIONS` | no | Questions without signing in, once per device, `0` to `100`. Off by default. Needs the Apple key above, with *DeviceCheck* switched on for it |
| `LUKAS_CLOUD_DEVICECHECK_URL` | no | For builds straight from Xcode: `https://api.development.devicecheck.apple.com`. TestFlight and the App Store use the default |
| `LUKAS_CLOUD_PUSH_URL` | no | For builds straight from Xcode: `https://api.sandbox.push.apple.com`. TestFlight and the App Store use the default |
| `LUKAS_CLOUD_PREMIUM_MODEL` | no | Models for demanding tasks of the paid plans, the first connected one answers: `anthropic:claude-opus-5-6,openai:gpt-6.3-astra` |
| `ANTHROPIC_API_KEY` | no | For Claude models |
| `LUKAS_CLOUD_SANDBOX` | no | `off` refuses test purchases. TestFlight and Apple's reviewers need them |
| `LUKAS_CLOUD_COMPUTER_TOKEN`, `LUKAS_CLOUD_COMPUTER_ENVIRONMENT` | no | Computers for the paid plans: a Railway project token and the ID of its environment, used for nothing else |
| `LUKAS_CLOUD_TEST_COMPUTER_MICROS` | no | Shared monthly limit for invited and temporary computers in micro-USD. Default and maximum 5,000,000. Zero disables new sponsored work. |
| `LUKAS_CLOUD_COMPUTER_REGION` | no | Where new computers are created, `europe-west4-drams3a` (Amsterdam). Existing ones stay where they are |
| `LUKAS_CLOUD_COMPUTER_PREPARE` | no | Set to `off` to use only an existing versioned base. Otherwise an enabled computer environment prepares its missing base once at service startup. |
| `LUKAS_NIMBLE` | no | `on` selects sponsored web research across all plans, including guests and personal model keys. Read [Nimble setup](../../docs/nimble.md) first. |
| `NIMBLE_API_KEY` | no | Service secret for one dedicated grant and database. |
| `LUKAS_NIMBLE_TEMPLATES` | no | Approved HTTPS path prefixes mapped to URL-only Extract Templates. |
| `BRAVE_SEARCH_API_KEY` | no | When Nimble is off, web search with Brave. Without it DuckDuckGo searches, and for paid plans OpenAI or Claude, see [Web search](../../docs/web-search.md) |

With own servers only, the Free plan works without any model provider.

In App Store Connect, create the four subscriptions `digital.hareb.lukas.pro.month`, `….pro.year`,
`….max.month` and `….max.year` in one group, with Max above Pro, and enter
`https://<address>/api/cloud/apple/notifications` for server notifications, version 2.

## Rules that hold

- **A sign-in belongs to one attempt.** Tokens of Apple and Google count only with a nonce this service
  issued, once.
- **Two ways in, one account, only with proof.** If the address of an Apple or Google sign-in already
  has an account, a code goes to that address first.
- **A purchase counts only with Apple's signature**, for this app, and for one account.
- **An invitation is a key.** It is shown once, works once and is never logged or listed.
- **Advertising needs two yeses,** one in the app and one from the mailbox, and one tap ends it.
- **Money has a ceiling everywhere:** per month in the paid plans, per day and week in Free, per answer, and
  per day for all free accounts together. It is taken before a request is sent, never only afterwards.
- **Nothing points to somebody else.** The database itself refuses a job, a file or a message that would belong
  to the conversation of another account.
- **Web pages and documents give no orders.** After foreign text, Lukas remembers nothing and opens
  only addresses that really appeared.

## Test it

```sh
ADMIN_DATABASE_URL=postgresql://… node --test services/cloud/cloud.test.mjs
node services/cloud/computer.check.mjs
node services/cloud/build.mjs && node apps/ios/scripts/live-check.mjs --cloud
```

The first command checks the service over HTTP against a real PostgreSQL. Models, mail and Apple are
stand-ins, the certificates of the "Apple" included. The second sets up a computer in Docker with the real
commands and tries to get out of it. The third lets the core of the iPhone app sign
in, chat, export and delete an account. On a Mac, `.github/workflows/ios.yml` walks the same way through
the app itself. None of them proves that the real Apple, Google, mail provider and
Railway accept your configuration: sign in once with each and let Lukas run one command before you open the service.

## Public iPhone build

For the patched public iPhone client set `LUKAS_CLOUD_STORE=1`. Keep owners unset, and do not
reuse a private trial database. Google requires Apple in this mode. For custom, fast or routed
endpoints, set `LUKAS_CLOUD_OTHER_AI` to a reviewed list of actual public recipient names.
Include downstream providers and constrain routing to this list. Never put keys or URLs there.
Change the disclosure revision in permission.ts for material changes, before routing any traffic.
All replicas must agree. Rolling mixed-policy instances are not suitable for this switch.
The app confirms the current recipients via PUT /api/cloud/permission. DELETE withdraws it.
Both require an authenticated account. Jobs, chats and website analysis check this permission.
Withdrawal cannot recall work already sent to processors. Logging out alone leaves jobs enabled.
Independently verify service agreements, subprocessors, retention and deletion before launch.
The JSON account export lists attachment metadata, not attachment bytes or a computer image.
Do not start a store deployment with the environment of the internal invitation tests.

## Home mailbox

The iPhone settings page under Plugins connects one inbox per signed-in, non-guest account. Cloud never imports Personal credentials. The account response carries a mailbox revision only. Disconnect removes the encrypted connection and any pending handoff. Account deletion cascades to the mailbox. To withdraw provider consent as well, remove the grant or app password at the provider.

- Configure the existing `LUKAS_CLOUD_SECRET` to enable encrypted storage. IMAP uses TLS on port 993 and fixed provider hosts for iCloud, Yahoo, Fastmail, GMX and WEB.DE. The phone supplies an app password at connection time only.
- Gmail uses the Gmail plugin provider with a separate web OAuth registration. Set `LUKAS_CLOUD_GMAIL_CLIENT`, `LUKAS_CLOUD_GMAIL_SECRET` and `LUKAS_CLOUD_GMAIL_ORIGIN` (public HTTPS origin of Cloud, no path). Enable the Gmail API and register the exact redirect `<origin>/api/plugins/google/callback`. Exclude callback query strings and request bodies from logs. The iOS Google sign-in client does not grant mail access.
- The callback returns to the phone. The original signed-in session must finish the one-use PKCE exchange within ten minutes. The Gmail plugin requests only `gmail.metadata` and reads `messagesUnread` for INBOX. IMAP uses only STATUS UNSEEN. No message bodies or subjects are returned or fed to a model.
- The app shows available providers from GET /api/cloud/mailbox. A missing Gmail registration hides Gmail. A failed provider, an absent connection or a zero count leaves the slot to other home content.

## Chat approvals and action history

Cloud uses its own `cloud.chat_actions` table. A reservation is scoped to the account and conversation. An unresolved identical operation holds across chats on that account. The original, unlocked conversation is the only place to record a review. The hold survives an interrupted handoff. A review records the observation and releases the hold without scheduling a retry. The account export includes action metadata for unlocked conversations. Deleting the conversation deletes its action history.

Installations, external skill transfers with arguments, deletion of a scheduled job or memory, form previews and form submissions use expiring, single-use cards. The first valid decision wins. A preview is never a grant to submit. A missing client capability, expiry, cancellation or refusal leaves the operation unapproved. Unanswered reservations expire after 15 minutes. A dispatch without a receipt becomes uncertain. Cleanup retains unresolved actions and removes completed records after 90 days.

### Optional Cloud form browser

The form tool is off unless both `LUKAS_CLOUD_BROWSER_URL` and `LUKAS_CLOUD_BROWSER_TOKEN` are configured. Use an isolated browser service with the matching `LUKAS_BROWSER_TOKEN`, an HTTPS origin or a private Railway service origin, and the web module. The browser service must support `/cloud/v1/form` and `/cloud/v1/live`. Route a live session to the same browser instance for its lifetime. A missing session stops the operation. There is no fallback to the unrestricted browser endpoint.

Eligible interactive chats on a paid plan or using a personal model key can inspect one explicit public HTTPS URL and preview a simple HTML form. The static path uses a fresh context with site scripts disabled on each phase. It accepts a single same-origin POST form with plain text, email, phone, URL or textarea fields. Logins, payments, file uploads, embedded forms and cross-origin entry are outside this scope. The service re-reads the form and compares its field layout and destination before sending the approved values. A click or HTTP success alone does not count as a submission receipt. An ambiguous response leaves the action open for review.

### Dynamic forms and site verification

A read-only inspection that finds no supported static form can open the same URL in a temporary Chromium session. On a landing page it can follow one clearly labeled same-origin application link. Detected verification stops static inspection. A live page can clear its own check during a short passive wait. An outstanding check ends the turn without interaction, handover, retries or an upgrade request.

Live entry requires approval of the destination and values in chat. The site may save input immediately. Sending requires a separate one-time approval. Only a single, unambiguous same-origin POST form with a matching layout, original submitter and unchanged entries is supported. A successful response and a visible confirmation are required. If the result is uncertain, the chat action stays open for review. Closing the turn releases the temporary browser.

### Prepared computer disks

The computer environment must be dedicated to this service. A configured installation uses one temporary, billable, isolated builder when its regional base is missing. This is separate from customer compute. No customer checkpoint, repository, runtime environment variables or service credentials are copied to the disk. The builder installs the packages and checks Python, JavaScript, the working directory, privileges and network isolation before saving. Its disk name is derived from the region and the setup and verification scripts. Startup uses a PostgreSQL session lock across replicas. A failed build never publishes an incomplete disk or falls back to installing software during a user request. Inspect the error and correct the cause before restarting the service.

Each new computer starts from that base. Restores use only the account's own UUID disk. A deletion keeps the prior meter generation and idle reservation in the cleanup queue until destruction is confirmed. Missing readings remain estimated for reconciliation. Never clear historical reservations based only on equal amounts or inferred ownership.
