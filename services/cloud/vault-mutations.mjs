// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// In-memory only. No account, object store, database or credentials required.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const dir = new URL("./src/", import.meta.url);
const source = await readFile(new URL("vault-storage.ts", dir), "utf8");
async function exercise(code) {
  const bundle = await build({ stdin: { contents: code, loader: "ts", resolveDir: fileURLToPath(dir) },
    platform: "node", format: "esm", bundle: true, write: false });
  const api = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
  const unit = 1024 ** 2;
  for (const [plan,total,file] of [["free",500,20],["pro",25600,500],["max",102400,2048]]) {
    assert.equal(api.allowances[plan].total, total*unit);
    assert.equal(api.allowances[plan].maxFile, file*unit);
  }
  assert.equal(api.PART, 4*unit);
  const bytes = Buffer.alloc(65536, 7), hash = api.digest(bytes);
  const packed = await api.pack(bytes);
  assert.equal(packed.compressed,true);
  assert.deepEqual(await api.unpack(packed.bytes,true,hash),bytes);
  await assert.rejects(api.unpack(bytes,false,"invalid"),/integrity/);
}
await exercise(source);
for (const [from,to] of [
  ["total: 500 * MiB","total: 50 * MiB"], ["25 * 1024 * MiB","25 * MiB"],
  ["100 * 1024 * MiB","10 * 1024 * MiB"], ["2048 * MiB","2047 * MiB"],
  ["PART = 4","PART = 8"], ["digest(raw) !== hash","false"], ["packed.length < data.length","false"],
]) {
  assert.ok(source.includes(from));
  await assert.rejects(exercise(source.replace(from,to)),{name:"AssertionError"},from);
}
