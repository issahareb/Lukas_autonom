# Show my day

On the Personal home page choose **Show my day** below the empty message box.
This opens a new chat in the selected interface language and uses the device's
time zone. The button stays out of the way while you type or use voice.
An unfinished handoff to Chat takes precedence. Open it before starting another.

You can also type `/today` or `/heute` in a private Personal chat. These
commands choose English or German respectively. Without a zone they use
`Europe/Berlin`. To specify another local day, try `/today America/New_York`,
`/today UTC` or `/heute Europe/Vienna`. The reply shows the date, read time,
UTC offset and zone. Each local midnight is calculated separately, including
days on which clocks change.

## What the snapshot covers

- The emergency stop, pending approvals and how many expire before midnight.
- New and in-progress phone inquiries, excluding the configured personal number.
- Due or overdue callbacks and recurring tasks. Missed and uncertain callback
  attempts updated today appear separately. Check the call history before
  retrying an uncertain call.
- The next six entries before midnight plus a count of the remainder. Entries
  include planned callbacks, approval expiries and the next scheduled run of
  each active recurring task. They are plans, not proof of execution.

The snapshot comes from a single PostgreSQL statement. It does not check
external calendars. An empty list says nothing about commitments outside these
records. It does not mark reports as read, approve anything or make a call.
The inbox only confirms an empty queue after a complete response. A failed
refresh can leave previous drafts visible alongside a warning.

## Privacy and failure handling

This is an authenticated owner command for Personal. It makes no model call
to prepare the reply. It omits telephone numbers, titles, approval arguments
and free-form notes. Like other chat messages the command and response are
stored in the conversation. Later ordinary messages can send chat history to
the configured model, so keep this conversation separate when needed.

Use the shortcut without attachments. An unavailable data source, busy chat,
invalid zone, case study or isolated workspace blocks the shortcut. There is
no model fallback for the command. Ordinary questions about today continue to
use the usual assistant.

## Reproduce the checks

Use the repository's [test environment](../../CONTRIBUTING.md) and a disposable
local PostgreSQL administrator URL in `ADMIN_DATABASE_URL`. The database test
creates, migrates and removes a separate test database. No provider key is needed.

```sh
node artifacts/api-server/bench/regression/today-briefing.mjs
(cd artifacts/api-server && node scripts/check-pending.mjs)
(cd artifacts/lukas-ui && ../../node_modules/.bin/vitest run src/pages/dashboard.test.tsx src/components/pending-actions.test.tsx)
```
