# Reviewing a case inside an employee application

[Enterprise installation](../../services/enterprise/README.en.md#docker-compose) · [Data controls](../../services/enterprise/README.en.md#customer-choices-before-startup) · [Integration checks](../../services/enterprise/panel.test.mjs)

A staff member selects a ticket, quote or order. The panel displays a short
record. The employee opens Enterprise, checks the fields, chooses an authorized
agent and model, and writes a question. The answer stays in Enterprise until
the employee chooses **Show in the case panel**. The parent application does
not receive the answer. Nothing is written back to the case.

This is an optional **standard Enterprise** feature. It is off by default
and disabled in demo mode. Use the existing [visitor widget](../../artifacts/api-server/public/widget.js)
on public websites. Never put an Enterprise access key in page code.

## Connect a test application

1. Use distinct HTTPS origins for the application and Enterprise. Give a test
   employee access to Writer, Company Brain or Analysis. Configure a permitted
   model. For a test with no provider calls, stop before **Send one request**
   or run the local checks below.
2. On the Enterprise server set `ENTERPRISE_PANEL_ORIGINS=https://staff.example.org`.
   For [Compose](../../compose.enterprise.yaml) use `.env.enterprise` and
   recreate the service. Separate up to twelve exact origins with commas.
   Paths, wildcards, credentials, query strings, default ports and trailing
   slashes are invalid. An invalid list prevents startup. Only numeric IPv4
   loopback may use HTTP for local development. The configured origins are
   visible in the response headers. Include only hostnames you may disclose.
3. Allow the Enterprise origin in the application's `frame-src`. Keep
   Enterprise's frame policy intact. A reverse proxy must preserve the
   page-specific `frame-ancestors` rule on `/panel`. A blanket proxy rule
   that forbids embedding every page will block it. Never weaken the
   dashboard or review page to make embedding work.
4. Insert the frame in a top-level staff application. Replace both example
   hostnames. Always send to an exact origin. The application supplies this
   small record explicitly. No third-party script runs on the staff page.

```html
<iframe id="case-panel" title="Lukas case review" width="360" height="760"
  style="max-width:100%;border:0" referrerpolicy="no-referrer"
  sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox">
</iframe>
<script type="module">
  const target = "https://enterprise.example.org";
  const frame = document.getElementById("case-panel");
  function selectRecord(record) {
    frame.contentWindow.postMessage({ type: "lukas.case.v1", record }, target);
  }
  frame.addEventListener("load", () => selectRecord({
    ref: "SO-4321", kind: "order", stage: "open", items: 5, due: "2027-01-02"
  }));
  frame.src = target + "/panel";
  // On each change send the replacement record, or selectRecord(null)
  // immediately when leaving the case or signing out.
</script>
```

5. Click **Open in Lukas**. Check the Enterprise address in the browser.
   Allow the new window for this site. Use a personal access key only in
   that window. For Entra, sign in through the organization in a separate
   tab and return to check access. If private browsing or opener isolation
   prevents the transfer, keep the controls in place and use Enterprise
   directly. The frame cannot collect a login.

## Fields and controls

| Field | Accepted values |
|---|---|
| `ref` | One to six uppercase ASCII letters, a hyphen and one to nine digits. Use an opaque case code. |
| `kind` | `order`, `quote` or `ticket` |
| `stage` | `open`, `waiting`, `ready` or `closed` |
| `items` | Optional integer from 1 to 10,000 |
| `due` | Optional valid date in `YYYY-MM-DD` form, years 2000 to 2099 |

A case code may identify a customer indirectly. Avoid sensitive records,
names, free text, credentials, URLs and internal notes. The browser and API
reject extra fields. A host-supplied record is unverified. It cannot grant
rights, prove an order exists or identify the employee. On any change send a
fresh selection. Replacing the record cancels its handoff. A provider request
that has already started can still finish and incur a charge.

The frame cannot call the API. It checks the origin and source window before
accepting a message. The top-level page and frame exchange data over a private
browser message port. A user must explicitly review each request. Changing the
question, agent, model or language clears the checkbox. No cookies or API keys
from the customer application are required. No page scraping, browser action,
host API, email, project write or MCP access is available through this channel.

Enterprise verifies the current employee identity, model and agent permissions,
document visibility and quotas. Roles are checked again before returning the
answer. A submitted request can send the selected record, the employee's
question and permitted knowledge to the model provider. A lookup can require
several model calls. The service records run metadata and usage, including
the request identifier used to suppress a duplicate submission. The case and
reply are excluded from conversation history. The provider's logging and
retention rules still apply. Review window contents and shared replies clear
after ten minutes while their pages are active. Close them explicitly on a
shared device. Entra logout is separate.

A lost confirmation leaves the outcome unclear. Review Enterprise activity
before opening a new request. Starting again creates a fresh request ID.
Removing an allowed origin requires a service restart. Drain old sessions
and close embedded windows before changing the configuration.

## Local verification

Use a disposable PostgreSQL database on `127.0.0.1` with an ordinary
`DATABASE_URL`, no connection options, a preinstalled Chromium for Playwright
and no real provider credentials. From the repository root run

```sh
node services/enterprise/build.mjs
node services/enterprise/panel.test.mjs
node services/enterprise/sso-server.test.mjs
```

The panel test uses a loopback model double and real PostgreSQL, Chromium
and Enterprise processes. It exercises two browser widths, roles, one-time
submission, case replacement, origin restrictions, explicit reply transfer,
private document isolation and access removal. The Entra check uses local
session fixtures. It does not certify Microsoft sign-in, a customer's app,
iOS Safari or a particular reverse proxy.
