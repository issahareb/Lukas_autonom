# L.U.K.A.S. Connect · ChatGPT plan preview

[Deutsch](README.de.md) · [OpenAI integration guide](https://developers.openai.com/siwc/token-sharing-open-source/) · [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

**iPhone agent preview** · [Run a Personal task with tools, memories and subagents on your dedicated server](PERSONAL-AGENT.md). The dashboard instructions below describe the separate text-only Connect flow.

For individuals running their own open-source Lukas installation. Eligible subscribers can submit text tasks from the normal dashboard, including on a phone. An independent helper runs on a personal computer with a browser. Shadow, remote control and an OpenAI API key are unnecessary. This is a preview using the documented open-source client flow. It has not been validated with a live subscription. A hosted commercial service needs separate OpenAI approval.

## Connect

1. Use the same revision of the dashboard, server and helper. Run one API replica with LUKAS_API_TOKEN and HTTPS (HTTP only on localhost or 127.0.0.1). Set no special Shadow flags. Use your own trusted installation. It can submit jobs and see their results.
2. On Windows, macOS or Linux with Go 1.26+, run `go run .` inside `services/chatgpt`. Alternatively run a verified build of LUKAS-Connect as a regular user. Do not disable operating system protections.
3. In **Settings → AI connections → ChatGPT plan** or the chat model menu, start pairing. Copy the entire pairing text into Connect within five minutes. Treat it as a secret. Check the displayed dashboard address before typing **yes**. Never paste other people's pairing texts.
4. Sign in directly with OpenAI on that computer and review the plan permission. Leave Connect running. Choose a model in your dashboard. Review your draft, then press **Run with plan**. Only this text goes to the model. Automatic routing starts off. No browsing, tools, attachments or access to previous chats.
5. Keep the same dashboard tab for the result. The request keeps running while the phone sleeps. Copy the result before the next task. Disconnect to clear it. Ctrl+C stops Connect. Check ChatGPT settings to revoke access if a session ended abruptly.

## Automatic plan routing in chat

After pairing, optionally enable **Automatic plan routing in chat**. The chosen plan model applies to this tab. Choose **Go to chat**, keep model and reasoning depth on **Auto**, and review the route above the input before sending.

- “Write a poem about snow” uses just that text with your plan. Cancel or copy the result on the plan page. The result stays separate from your chat history.
- “Send an SMS”, attachments, a fixed model or ambiguous requests prompt for confirmation before regular chat submission. API costs may apply. Existing action approvals still apply.
- With routing enabled, regular home prompts open as drafts in chat. `/today` stays local. Voice, background jobs, ongoing tool chains and approval responses keep their usual routes and may incur costs.
- Routing uses simple English and German language patterns and can make mistakes. If interrupted, check the plan page first. Lukas does not retry automatically. After expiry you can switch off paused routing and pair again.

## Limits and privacy

- Plan limits and optionally enabled credits apply. Check ChatGPT usage settings. There is no API-key fallback or automatic retry. Stopping cannot reverse usage already incurred. Limits and exact model availability depend on OpenAI.
- One active task, up to 10 dispatches per connection. New tasks accepted by the helper for up to 55 minutes. A started request streams for up to 90 minutes while connected. No provider background mode. Input up to 32,000 UTF-8 bytes and output up to 64,000. Partial or interrupted streams are not accepted as complete. Status requests do not call a model. A failed connection may need fresh pairing.
- The API holds separate random controller and device capabilities and the current task in process memory for at most three hours after pairing. A restart loses them. The browser holds its controller capability in session storage. Do not share a browser profile or clone tabs. The personal dashboard uses one operator token and is not a multi-tenant identity system.
- OpenAI tokens stay in helper memory. The app stores the host ID, registration IDs and pseudonymous account identifiers in Lukas-Connect/profile.json under the OS user configuration directory. It attempts to revoke the renewable session on normal exit. The app does not use or persist refresh tokens for silent re-login.
- The server checks its emergency stop, daily gate, model route and sensitive data filter. Plan usage is separate from API cost accounting. No files, screen contents, chat history or business context are added. Never enter private keys or confidential information.

## Verification

Run `go mod verify`, `go vet ./...`, `go test -race ./...` and `go build -trimpath .` here. From the repository root with Node 24 and npm dependencies, run `node --import tsx --test services/chatgpt/relay.test.mjs`. Tests use synthetic responses only.
