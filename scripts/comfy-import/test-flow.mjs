// SPDX-License-Identifier: AGPL-3.0-only
// Offline integration via stdin/stdout only. No listener, provider or Pod needed.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { modelImport } from "../../artifacts/api-server/src/model-import.ts";
const handler = modelImport(async () => true);
const worker = "f".repeat(32);
process.env.LUKAS_API_TOKEN = randomBytes(32).toString("hex");
process.env.COMFY_IMPORT_TOKEN = randomBytes(32).toString("hex");
process.env.COMFY_IMPORT_ENABLED = "1";
process.env.LUKAS_MODEL_PRIVACY = "standard";
async function request(path, body) {
  const agent = path === "/worker";
  const token = agent
    ? process.env.COMFY_IMPORT_TOKEN
    : process.env.LUKAS_API_TOKEN;
  let result;
  await handler(
    {
      path,
      body: agent ? { worker, ...body } : body,
      headers: { authorization: "Bearer " + token },
      is: () => true,
    },
    {
      set() {},
      sendStatus(n) {
        assert.equal(n, 204);
      },
      json(out) {
        result = out;
      },
    },
  );
  return result;
}
const pod = (body) => request("/worker", body);
const user = (body) => request("/owner", body);
await pod({ op: "poll" });
await user({ op: "inspect", link: "https://huggingface.co/user/model" });
const task = await pod({ op: "poll" });
const proc = spawn(
  "python3",
  [
    "-B",
    "-u",
    "-c",
    `
from test_worker import *
import sys
def rpc(**msg):
    print(json.dumps(msg))
    return json.loads(input())
fixture=WorkerTests()
fixture.setUp()
try:
    task=json.loads(input())
    items=w.inspect(task["link"],lambda _:fixture.fixture)
    approval=rpc(op="offer",id=task["id"],choices=[i for i,_ in items.values()])
    selected=approval["selected"]
    sha=selected["sha256"]
    def confirm(op):
        assert rpc(op=op,id=approval["id"],sha256=sha)=="ok"
    status,name=w.install(fixture.root,selected,items[sha],confirm,lambda *_: Fake(fixture.data))
    assert fixture.name.read_bytes()==fixture.data
    print(json.dumps(dict(op="finish",id=approval["id"],phase=status,filename=name)))
finally:
    fixture.doCleanups()
`,
  ],
  {
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
    cwd: import.meta.dirname,
    stdio: ["pipe", "pipe", "inherit"],
    timeout: 10000,
  },
);
const exited = once(proc, "exit");
const send = (body) => proc.stdin.write(JSON.stringify(body) + "\n");
send(task);
for await (const line of createInterface({ input: proc.stdout })) {
  const body = JSON.parse(line);
  await pod(body);
  if (body.op === "offer") {
    const { job } = await user({ op: "status" });
    assert.equal(job.phase, "review");
    const file = job.choices[0];
    await user({
      op: "approve",
      confirm: true,
      id: job.id,
      sha256: file.sha256,
      folder: file.folder,
    });
    send(await pod({ op: "poll" }));
  } else if (body.op === "publish") send("ok");
}
assert.equal((await exited)[0], 0);
assert.equal((await user({ op: "status" })).job.phase, "installed");
console.log(
  "PASS • synthetic source → review → approval → worker → verified file → receipt",
);
