# Start page

The first screen holds the question to Lukas and up to three prompts. Scroll down, or press the handle at the lower edge, for the inbox, reports and widgets. The handle shows how many items wait for you. The emergency stop stays at the top.

## Prompts

A prompt only fills the input field or reopens a conversation with a draft. Nothing is sent and no model is called until you send it. The prompts come from

- work that stopped on the way in the last 14 days
- your three most recently pushed GitHub repositories and their open pull requests, when `GITHUB_TOKEN` is set
- connections that are signed in, switched on and have at least one released tool
- new call enquiries, active goals and the last conversation
- the mailbox, when `EMAIL_USER` and `EMAIL_APP_PASSWORD` are set. Only the setting is checked, no mail is read

GitHub answers are kept for ten minutes. If GitHub is slow or unavailable, the page shows the other prompts. Without any of these sources there are three general questions.

# Personal home widgets

Choose **Customize widgets** on Home. Add Revenue and Ad campaigns, move them with the arrows and hide any optional card. Preferences live in this browser on this device. Resetting the layout leaves reports and feeds intact. The stack of suggestions is hidden until you add it. The inbox and emergency stop remain available. Suggestions use rules over the visible reports and the current phone, inbox and goals state. Opening the stack makes no model call. No advertising account is required.

## Import a report

Set the Personal owner token, use HTTPS and apply the repository migrations before opening the dashboard. Each Personal installation has one owner. These endpoints are not Enterprise tenant APIs. Select a widget, download the empty template, then use **Choose CSV** to preview a UTF-8 file. Exports from Numbers, Excel and Sheets work with comma, semicolon or tab delimiters. Check the dates, currency, totals and row count before saving.

Revenue example with refunds included in the daily total

```csv
date;amount;currency
2026-03-01;120.50;EUR
2026-03-02;-10.25;EUR
```

Campaign reporting example

```csv
date;campaign;spend;clicks;conversions;currency
2026-03-01;Search;32.15;90;3;EUR
2026-03-01;Display;8.10;120;0;EUR
```

Use one row per day for revenue and one per day and unique campaign label for ads. Use one reporting timezone, consistent labels and a single currency per file (EUR, USD, GBP or CHF). Use dates as shown or DD.MM.YYYY. Amounts accept a decimal point or comma and at most two decimal places. Omit grouping separators. Clicks and conversions must be whole nonnegative counts. Avoid rounding fractional attributed conversions into whole counts. Limits are 512 KiB, 5,000 rows and 200 campaign labels. Remove customer details, extra columns and confidential data **before** sending. Preview is processed by your private server. Saving replaces the complete report in that widget. Only the summarized snapshot is retained in the application table. Backups have their own retention. Daily revenue is plotted for the last 30 reported days. Missing dates are not zeros.

The dashboard displays total ad spend, clicks, conversions and aggregate cost per conversion when defined. Inspect individual campaigns by opening the card. No ad spend is attributed to revenue automatically. No model receives report data from this feature. These cards cannot edit campaigns, change bids, pause delivery or spend money. An external MCP connector would have its own access scope and approval requirements.

## Optional automatic updates

Open the widget, choose **Create feed key** and copy the write-only key and destination URL. One key covers one widget. Store it privately in your own scheduler. Never share your owner token or paste keys into chat. Only the key digest is stored. To rotate or disable it, disconnect the source. The last report remains until deleted or replaced. While connected, manual replacement and deletion are blocked. A newly connected widget may still show an earlier import until the first successful delivery. Check the last import time. Hiding a widget does not revoke the key.

The source sends one full snapshot on its own schedule. This works while the dashboard is closed. An open dashboard polls every minute while visible and refreshes on return. No process fetches arbitrary URLs. An iPhone Shortcuts walkthrough is inside the widget. Phone-based automations depend on the phone and an updated file. Use a server-side scheduler for unattended updates.

Send a POST to `/api/home-feed/revenue` or `/api/home-feed/campaigns`. Use the CSV bytes as the request body and these headers.

```text
Content-Type: text/csv
Authorization: Bearer <widget write key>
X-Snapshot-Time: <ISO 8601 with timezone or Unix milliseconds>
```

Capture the timestamp when producing the snapshot, within five minutes of the receiving server's clock. Strictly older or repeated timestamps cannot replace the last accepted snapshot. Success returns 204. Check credentials on 401, clock or size on 400, timestamp ordering on 409, content type on 415 and CSV data on 422. Do not retry an old export with a new timestamp. On failure check the last saved report and fix the source. No read credentials are required.

## Example with a private Google Sheet

Use a dedicated spreadsheet containing **only** the exact report columns. Set the tab name to `Report`. Keep access to the script and sheet private. In Apps Script create two script properties, `LUKAS_DESTINATION` and `LUKAS_FEED_KEY`, using the values from this widget. Verify the destination host is your own trusted HTTPS deployment. Select the function below, test it once and check the last import. Then optionally set a time-driven trigger. This is a source-side example. It does not publish the sheet. No trigger is installed by L.U.K.A.S.

```js
function sendHomeReport() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty("LUKAS_DESTINATION");
  const key = props.getProperty("LUKAS_FEED_KEY");
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?\/api\/home-feed\/(revenue|campaigns)$/.test(url)
      || !/^lkfeed_[0-9a-f]{64}$/.test(key)) throw Error("Check destination and key");
  const stamp = new Date().toISOString();
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const rows = book.getSheetByName("Report").getDataRange().getValues();
  const header = url.endsWith("/revenue") ? "date;amount;currency" :
    "date;campaign;spend;clicks;conversions;currency";
  if (rows.length < 2 || rows[0].join(";") !== header) throw Error("Check report columns");
  const cell = value => '"' + String(value instanceof Date
    ? Utilities.formatDate(value, book.getSpreadsheetTimeZone(), "yyyy-MM-dd")
    : value).replace(/"/g, '""') + '"';
  const csv = rows.map(row => row.map(cell).join(";")).join("\n");
  const result = UrlFetchApp.fetch(url, {
    method: "post", contentType: "text/csv", payload: csv, followRedirects: false,
    muteHttpExceptions: true, headers: { Authorization: "Bearer " + key, "X-Snapshot-Time": stamp }
  });
  if (result.getResponseCode() !== 204) throw Error("Import status " + result.getResponseCode());
}
```

## Verification

Run `node --import tsx artifacts/api-server/scripts/home-metrics.test.mjs` from the repository root and `npm test --workspace @workspace/lukas-ui`. The API tests use in-memory PGlite and a temporary loopback HTTP listener. No live advertising, model, customer data or payment service is needed.
