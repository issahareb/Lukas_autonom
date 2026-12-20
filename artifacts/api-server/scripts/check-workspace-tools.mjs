// SPDX-License-Identifier: AGPL-3.0-only
import { buildSync } from "esbuild";
import assert from "node:assert/strict";
const code = buildSync({
  entryPoints: ["src/lib/workspace-tools.ts"],
  bundle: true,
  format: "esm",
  write: false,
}).outputFiles[0].text;
const { checkWorkspaceCall, workspaceSchema, workspaceFeedback } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
assert.deepEqual(workspaceSchema.parameters.required, ["tool", "args"]);
const names = ["exec", "read_file", "write_file", "view_image"];
assert.deepEqual(workspaceSchema.parameters.properties.tool.enum, [
  ...names,
  ...names.map((n) => "mcp__workspace__" + n),
]);
const valid = [
  { tool: "exec", args: { command: "pwd" } },
  { tool: "mcp__workspace__exec", args: { command: "pwd", timeout: 300 } },
  { tool: "read_file", args: { path: "report", offset: 0, limit: 30000 } },
  { tool: "view_image", args: { path: "example.png", ocr: false } },
  { tool: "write_file", args: { path: "empty", content: "" } },
];
for (const input of valid)
  for (const opt of [{}, { server: "workspace" }]) checkWorkspaceCall("mcp_call", { ...opt, ...input });
const invalid = [
  {},
  { tool: "exec" },
  { tool: "exec", args: {} },
  { tool: "exec", args: [] },
  { tool: "exec", args: "{}" },
  { tool: "exec", args: { command: "   " } },
  { tool: "exec", args: { command: "pwd", timeout: 9999 } },
  { tool: 'exec<arg_key>args</arg_key><arg_value>{"command":"dummy-secret"}' },
  { tool: "exec", args: { path: "a" } },
  { tool: "read_file", args: { command: "pwd" } },
  { tool: "read_file", args: { path: "a", offset: -1 } },
  { tool: "read_file", args: { path: "a", limit: 1.2 } },
  { tool: "write_file", args: { path: "test" } },
  { tool: "write_file", args: { content: "x" } },
  { tool: "view_image", args: { path: "a", ocr: "false" } },
  { tool: "mcp__other__exec", args: { command: "pwd" } },
  { ...valid[0], server: "other" },
  { ...valid[0], extra: "bad" },
  { tool: "lies_ergebnis", args: {} },
  { tool: "__proto__", args: {} },
  { tool: "web_search", args: { query: "test" } },
];
for (const input of invalid)
  assert.throws(
    () => checkWorkspaceCall("mcp_call", input),
    (e) => e.message.includes("Nothing executed") && !e.message.includes("dummy-secret"),
  );
assert.throws(() => checkWorkspaceCall("web_search", {}));
for (const name of ["lies_ergebnis", "mcp_find_tool"]) checkWorkspaceCall(name, {});
const empty = '[exit 0]\n{"query":"test","count":0,"results":[]}';
for (const name of ["exec", "mcp__workspace__exec"]) {
  const hint = workspaceFeedback(name, empty);
  assert(hint.startsWith(empty));
  assert.match(hint, /No search evidence/);
  assert.match(hint, /Respect denials/);
}
for (const txt of [
  empty + " text",
  empty.slice(0, -1),
  empty.replace("exit 0", "exit 1"),
  empty.replace(":0", ":1"),
  empty.replace("[]", "[1]"),
  empty.replace("query", "unrelated"),
  empty.replace("test", "a".repeat(10100)),
  '[exit 0]\n{"query":"q","count":0}',
  "[exit 0]\nempty",
])
  assert.equal(workspaceFeedback("exec", txt), txt);
assert.equal(workspaceFeedback("read_file", empty), empty);
console.log("PASS isolated workspace tool contract and empty evidence handling");
