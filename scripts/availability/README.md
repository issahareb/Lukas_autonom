# Off-host outage alerts

Install on a second Linux host outside the application's failure domain. No
application token, customer data or model provider is needed. The monitor is
opt-in. It sends a text payload to a compatible private HTTPS webhook.

Place watch.mjs in /opt/lukas-watch and both unit files in /etc/systemd/system.
Use Node 22 at /usr/bin/node. Create /etc/lukas-watch/personal.env (root, 0600)
with WATCH_NAME=personal, WATCH_URL=https://YOUR-DOMAIN/api/healthz and
WATCH_WEBHOOK set to the alert receiver URL, one assignment per line.
Use another file and instance name for Enterprise with /health (includes SQL).
Personal health covers the process only. For /api/readyz use a restricted
gateway that authenticates only this read from the monitor host. Do not copy
an API administrator token to the watcher or expose diagnostic responses.

After approval, reload systemd and enable lukas-watch@personal.timer on the
monitor host. One instance per endpoint prevents overlapping probes. Confirm
three consecutive failures on a disposable target send one notification,
continued failure stays quiet and recovery sends a second notification.
An unsuccessful delivery retries on the next tick while the condition holds.
If delivery succeeded before a crash, duplicates are possible. Monitor timer
silence and failed service units separately. Stop the timer to roll back.
Offline unit cases are in watch.test.mjs. No installation or drill is implied.
