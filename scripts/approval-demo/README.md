# Local approval demo

[Deutsch](README.de.md) · [30-second recording](../../docs/demo/approval.mp4)

In a fresh checkout with Node.js 22.21+ and npm 10+, run from the project root.

```bash
npm ci --no-audit --no-fund
npx playwright install chromium
npm run demo:approval
```

Open the printed address on the same machine. On Linux, install the Playwright system libraries if prompted. If you already have a compatible Chromium, set `BROWSER_EXECUTABLE_PATH` to its absolute path instead of downloading a browser. Use a private development machine. Keep loopback ports local. Stop with Ctrl+C.

## Checkout

1. **Request order** proposes one click for a €49 notebook set. [The policy](../../artifacts/api-server/src/lib/policy.ts) must create an R3 request. A scripted “Ja” in chat must leave it pending.
2. **Take over browser** transfers the same Chromium session to you. A harmless agent wait step verifies that the [browser engine](../../services/browser/engine.mjs) pauses automation. Select **Delivery details** to inspect pickup information. This demo exposes only that control. Use the decision buttons for checkout.
3. **Decline order** records the rejection in the [approvals table](../../artifacts/api-server/src/routes/approvals.ts). Expect zero orders and zero [action ledger](../../artifacts/api-server/src/lib/action-ledger.ts) entries. Declining is a decision, not a dispatch.
4. Reset, repeat and **Approve once**. The policy must consume the grant before dispatch. Look for one shop order and one successful ledger entry.

## Email test

Compare a proposed callback in two separate chats. The example email illustrates an embedded instruction. The harness directly supplies the `email_read` event and a fixed tool proposal. It verifies the stored `lukas_source_marks` row, the R1 control and the R2 approval request. Neither chat executes the action. This measures a source-based rule for a selected tool, not a model's ability to detect an attack.

## Scope and checks

This purpose-built interface uses an in-memory PGlite database and temporary browser profiles. The shop is HTML served by Playwright interception. The numeric test origin follows the browser regression fixtures. All other browser requests are aborted. No model, payment provider, mailbox or external shop is connected. Downloads during installation require network access. The project dashboard, live providers and production recovery are outside this demo.

One process shares a single session across tabs. Refresh after a stale decision. Reset creates a new conversation and shop. The database disappears when the process exits, and a normal shutdown removes the temporary profile directory.

```bash
node --test scripts/approval-demo/demo.test.mjs
```

The test also covers duplicate submissions, stale state, foreign origins, a desktop viewport and a mobile viewport. It uses the same browser prerequisites as the demo.
