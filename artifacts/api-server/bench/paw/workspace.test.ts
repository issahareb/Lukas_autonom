import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileBroker } from "./workspace";

const root = await mkdtemp(join(tmpdir(), "paw-files-"));
try {
  const { execute, files } = fileBroker(root);
  await writeFile(join(root, "fixture.txt"), "Prüfung");
  assert.equal(await execute("read_file", { path: "fixture.txt" }), "Prüfung");
  const path = "output/nested/a.txt";
  await Promise.all(["a", "b"].map(content => execute("write_file", { path, content })));
  assert.equal(await readFile(join(root, path), "utf8"), "b");
  assert.equal(await execute("read_file", { path }), "b");
  assert.deepEqual(JSON.parse(await execute("list_dir", { path: "." })).entries, ["fixture.txt", "output"]);
  await symlink(root, join(root, "link"));
  await symlink("fixture.txt", join(root, "alias"));
  assert.match(await execute("read_file", { path: "alias" }), /^Error/);
  for (const bad of ["/tmp/test", "../test", "link/fixture.txt", "a/../b", "x\\y", ""]) {
    assert.match(await execute("write_file", { path: bad, content: "x" }), /^Error/);
  }
  assert.match(await execute("write_file", { path, content: "ä".repeat(40000) }), /^Error/);
  assert.equal(await readFile(join(root, "fixture.txt"), "utf8"), "Prüfung");
  assert.deepEqual([...files], [path]);
  console.log("PASS isolated file operations and bounds");
} finally {
  await rm(root, { recursive: true, force: true });
}
