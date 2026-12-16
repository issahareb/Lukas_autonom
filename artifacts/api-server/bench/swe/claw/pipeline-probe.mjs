// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Pipeline probe for Claw-SWE-Bench WITHOUT a real model.
 *
 * Starts a scripted OpenAI-compatible server that plays the model: it applies
 * a given patch through Lukas' own bash tool, runs a check, and calls finish.
 * Fed the instance's gold patch, the official evaluation must report the
 * instance as resolved — which proves adapter, coder, patch capture and
 * harness are wired correctly. It says nothing about Lukas' solving ability.
 *
 *   node pipeline-probe.mjs <patch-file> [port]
 *   # then, in another shell:
 *   LUKAS_MODEL_CODE=local:probe LUKAS_LOCAL_BASE_URL=http://127.0.0.1:<port>/v1 \
 *     bash lauf.sh probe-1 <instance-file>
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const patch = readFileSync(process.argv[2], "utf8");
const port = Number(process.argv[3] ?? 18765);
const ruf = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const drehbuch = [
  [ruf("p1", "bash", { command: "git status --short && git log --oneline -1" })],
  [ruf("p2", "bash", { command: `cat > /tmp/probe.patch <<'LUKAS_PROBE_EOF'\n${patch}\nLUKAS_PROBE_EOF\ngit apply --whitespace=nowarn /tmp/probe.patch && git diff --stat` })],
  [ruf("p3", "bash", { command: "git diff --stat && python -c 'print(\"probe ok\")'" })],
  [ruf("p4", "finish", { summary: "pipeline probe: patch applied" })],
];
let n = 0;
createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const j = JSON.parse(body || "{}");
    // Each new conversation (only system + user message) restarts the script.
    if ((j.messages ?? []).filter((m) => m.role === "assistant").length === 0) n = 0;
    const schritt = drehbuch[n++] ?? [];
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      id: `probe${n}`, model: j.model,
      choices: [{ finish_reason: schritt.length ? "tool_calls" : "stop", message: { role: "assistant", content: schritt.length ? "" : "done", tool_calls: schritt.length ? schritt : undefined } }],
      usage: { prompt_tokens: 100, completion_tokens: 10 },
    }));
  });
}).listen(port, "127.0.0.1", () => console.log(`pipeline probe listening on ${port}`));
