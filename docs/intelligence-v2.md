# Personal L.U.K.A.S. · Events and results review

The features are autonomous runs, the interactive chat, the public widget and the telephony keep their previous processes, and the Enterprise service runs with its own database, other permissions and its own permission model.

## Operation

The extension is off by default. Provide at least one model independent of the executing model and shared for private data prior to activation. LUKAS_REVIEW_MODELS contains comma-separated values in the provider and model format, for example `local:pruefer-a,local:pruefer-b`. The names in the example are placeholders. LUKAS_SUPERVISION =true enables the extension on service launch. LUKAS_BACKGROUND_PAUSED and LUKAS_AUTONOMY_ENABLED still have priority. PostgreSQL must allow the creation of tables, functions and triggers in the private schema.

A new target entry, modified target data, a given authorisation and a response to a message trigger the workload check, which runs only after committing, and signals are collected for five seconds and processed at most every five minutes. The regular timer remains active, and if the notification connection is interrupted, the query will reach 30 seconds apart, and multiple instances will share an entry and the existing PostgreSQL lock. If there is no budget, break or event, no new autonomous model job starts, and the standard timer is also preserved for missed events.

## Test and resumption

The order is marked as pending nuclear after execution, the examiner receives a limited extract of the active targets, the draft results and tool names with success marks, and this information may be confidential. Diary, approval parameters and tool arguments are not handed over separately; local authors are only allowed local test models; models with identical identifiers are excluded. Different aliases of the same physical model must be avoided by the operator.

Multiple workers can perform different open tests. A stored design can be rechecked after a restart. If the output is unclear after a model call is started, there is no automatic repetition. A review without valid judgment does not produce a positive summary; the review controls the results report; actions already performed are not reversed; the existing approvals for tools remain relevant.

With the worker in operation, accepted checks which are still open after two minutes and drafts which are not processed after 24 hours are terminated as unresolved. If the function is deactivated, this worker does not clean up. Check open tests before switching off. If necessary, the triggers can be removed separately using the names lukas_goal_wake, lukas_approval_wake and lukas_reply_wake.

## Learning and consumption

A test sequence consists of two to five firmly permitted steps, a sequence is reused in the respective task class once it has been confirmed at least three times and not once rejected, and the last 20 decisions count within 30 days. A changed sequence of steps is evaluated separately. The history contains model, judgment, category, check steps, time and tokens. model text never becomes a freely executable statement. The approved test models are distributed over normal orders up to five measurements per model, after which the service prefers the lowest average number of tokens.

## Test

Run in API working directory with installed project, Node.js and local PostgreSQL administration access in ADMIN_DATABASE_URL.

```sh
node --import tsx scripts/check-supervision.mjs
```

The test creates a randomly named database on 127.0.0.1 and uses a local HTTP test server. It does not require productive keys. Additionally, npm run typecheck checks the existing regression tests. Before productive activation, take the same tasks with released real models.

## Release events only

LUKAS_GOAL_EVENTS_ONLY=true and LUKAS_SUPERVISION=true activates exclusively the event-driven goal runner including the result checking even when the background pause is active. The previous periodic goal loop is not used in this mode. Other services continue to honor LUKAS_BACKGROUND_PAUSED. Set LUKAS_GOAL_EVENTS_ONLY to false to end the exception. The first activation tests a synthetic computing task with Luna before opening the HTTP port, a correct response and a deliberately incorrect response with Terra and Sol, and both review models must be approved. The test data for the reuse of a evaluated routine remain in a temporary table and, after successful acceptance, the test bench is recorded in the database.
