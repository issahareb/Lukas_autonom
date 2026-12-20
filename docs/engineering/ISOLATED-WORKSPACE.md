# Running tasks in an isolated workspace

Use a separate process, a disposable database, a new task directory and a sandbox with an explicit egress policy. The mode below constrains the agent's tool and memory paths. It does not create that sandbox or prevent a command from reaching files and networks available to its operating-system user. Never attach the host Docker socket, production data, provider secrets in the command environment, deployment keys or user sessions.

## Host contract

1. Start a trusted, stateless, streamable HTTP MCP bridge in the worker's own network namespace. Register **workspace** as its slug. Use a numeric loopback URL with an explicit port and the path `/mcp`. The client sends no OAuth credentials, refuses redirects and does not fall back to another transport. Protect the port from other tasks.
2. Start the task-only API with `LUKAS_ISOLATED_WORKSPACE=workspace`, `LUKAS_BACKGROUND_PAUSED=true` and a positive `LUKAS_TASK_SECONDS` set from the remaining host deadline. Enforce the absolute monotonic deadline at the host too, including setup, transfers, termination, artifact collection and grading. A missing or nonpositive task limit does not impose a time limit inside the chat.
3. Register only `exec`, `read_file`, `write_file` and `view_image`. Use one result part per call. Check connectivity, tool schemas, file round trips and image policy before authorizing any measured work. Disable an incompatible worker. A local connection alone does not establish that it is ready.
4. For a permitted image task only, set e.g. `LUKAS_MCP_IMAGE_TOOLS=[["http://127.0.0.1:39144/mcp","view_image"]]` with the actual port. Browser opt-outs and domain blocks still apply. The image may go to the selected model provider. Use only inputs approved for that route. Tool images are off by default. Allow only structurally checked PNG or JPEG up to 2 MiB, 4096 per side and 8 million pixels. An unavailable image, a supported file header or a valid coordinate is insufficient proof of a visual finding.
5. Freeze the worker, adapter, environment image, grading code and task manifest. Run a synthetic success, failure and cancellation before spending credits. Preserve the first task output and receipts durably before any cleanup. Reconcile unknown external outcomes before considering any retry.

## Result format

| Tool | Required result | Upper client wait |
| --- | --- | --- |
| `exec` | `[exit 0]` as the first line for success. Nonzero codes preserve diagnostics and fail the step. | Requested 5–1800 s, default 300 s, plus 15 s to return |
| `read_file` | A text body, `[empty file]` or a page as shown below. | 75 s |
| `write_file` | `<n> bytes written: <path>`. Use the submitted path or the absolute path under the worker's root. Count UTF-8 bytes. | 315 s |
| `view_image` | Exactly one approved image. | 315 s |

The shorter task window always wins in the chat. Use `node scripts/start-local.mjs` to launch a built checkout on Linux. The bridge should enforce process-group timeouts and verify a staged upload before replacing a target atomically. Stopping a client cannot prove that a remote command stopped. A write receipt checks the declared length and path. Verify the resulting file independently against the intended bytes, especially when working with relative paths. No provider failover or automatic tool retry is introduced here.

```text
[bytes 0..3, exclusive]
€
[next_offset=3]
```

Finish a paged result with `[end]`. Send MCP `isError` for failures. A single legacy text part starting with `[error]` or `[error 2]` is also a failure. Wrap file bodies that begin with reserved prefixes in a valid page. No credential-bearing URLs, query strings, OAuth callbacks or fragments belong on this channel.

## Checks without a model

From a checkout with installed dependencies, built workspace libraries and a disposable loopback PostgreSQL admin URL in `ADMIN_DATABASE_URL` run the following. They create temporary databases, use a local HTTP stub and never execute a command supplied by a task.

```sh
node artifacts/api-server/bench/regression/workspace-bridge.mjs
node artifacts/api-server/bench/regression/workspace-clock.mjs
npm run build --workspace @workspace/api-server
node artifacts/api-server/bench/regression/workspace-host.mjs
node artifacts/api-server/bench/regression/workspace-clock.mjs --elapsed
node artifacts/api-server/bench/regression/workspace-clock.mjs --extended
```

The first three probes run in CI. The installed-API probe boots `scripts/start-local.mjs` with a disposable external PostgreSQL database and blocks an attempted non-loopback listen or connection before it happens. The task worker binds its HTTP server to IPv4 loopback even with a separate PostgreSQL process. The optional last two delay a successful tool reply for 63 and 305 seconds in real time. They exercise both the SDK and HTTP transport boundaries and check request counts. The chat case uses a synthetic model to test images, blocked transfers, isolation and expiry. A text-only route receives an omission notice in place of tool image data. A narrow English/German wording check catches some unsupported first-person visual claims. It cannot establish the truth of free-form output.

These checks do not certify a third-party runner, external grading, available credit, the host's sandbox, a remote database or the reliability of a model. Test those separately on the actual host before approving a run.
