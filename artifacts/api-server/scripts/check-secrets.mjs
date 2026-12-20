// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Secrets on first launch. - without LUKAS_DATEN_DIR nothing is generated (volatile container!) -
 * with data folder generated: missing values, file with 0600, values in env - second start reads the
 * same values (otherwise AI keys would be lost) - set environment variables win and do not end up in
 * the file
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const buildValue = mkdtempSync(join(process.cwd(), ".geheimnis-check-"));
const data = mkdtempSync(join(tmpdir(), "lukas-daten-"));
let n = 0;
try {
  await build({
    entryPoints: [join(process.cwd(), "src/lib/secrets.ts")],
    bundle: true, platform: "node", format: "esm", outfile: join(buildValue, "g.mjs"), logLevel: "silent",
  });
  const { ladeOderErzeugeGeheimnisse: loadOrCreateSecrets, GEHEIMNIS_DATEI: SECRET_FILE } = await import(pathToFileURL(join(buildValue, "g.mjs")).href);

  const without = {};
  const s0 = loadOrCreateSecrets(without);
  assert.equal(s0.erzeugt.length, 0); assert.equal(without.LUKAS_API_TOKEN, undefined); n++;

  const env1 = { LUKAS_DATEN_DIR: join(data, "neu") };
  const s1 = loadOrCreateSecrets(env1);
  assert.deepEqual(s1.erzeugt.sort(), ["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL"]); n++;
  assert.ok(env1.LUKAS_API_TOKEN.length >= 40 && env1.LUKAS_TRESOR_SCHLUESSEL.length >= 40); n++;
  assert.notEqual(env1.LUKAS_API_TOKEN, env1.LUKAS_TRESOR_SCHLUESSEL); n++;
  const file = join(data, "neu", SECRET_FILE);
  assert.equal(statSync(file).mode & 0o777, 0o600); n++;

  const env2 = { LUKAS_DATEN_DIR: join(data, "neu") };
  const s2 = loadOrCreateSecrets(env2);
  assert.equal(s2.erzeugt.length, 0); assert.equal(s2.geladen.length, 2); n++;
  assert.equal(env2.LUKAS_TRESOR_SCHLUESSEL, env1.LUKAS_TRESOR_SCHLUESSEL); n++;

  const env3 = { LUKAS_DATEN_DIR: join(data, "gesetzt"), LUKAS_API_TOKEN: "vom-betreiber-gesetzt-123" };
  loadOrCreateSecrets(env3);
  assert.equal(env3.LUKAS_API_TOKEN, "vom-betreiber-gesetzt-123"); n++;
  const content = JSON.parse(readFileSync(join(data, "gesetzt", SECRET_FILE), "utf8"));
  assert.equal(content.LUKAS_API_TOKEN, undefined); assert.ok(content.LUKAS_TRESOR_SCHLUESSEL); n++;

  const env4 = { LUKAS_DATEN_DIR: join(data, "voll"), LUKAS_API_TOKEN: "a".repeat(20), LUKAS_TRESOR_SCHLUESSEL: "b".repeat(20) };
  loadOrCreateSecrets(env4);
  assert.equal(existsSync(join(data, "voll", SECRET_FILE)), false); n++;

  if (process.platform === "linux") {
    // Use a private mount table fixture. Nothing is mounted on the test host.
    const entry = readFileSync(new URL("../../../scripts/container-entrypoint.sh",import.meta.url),"utf8");
    const start = entry.replaceAll("/proc/self/mounts", '"$TEST_MOUNTS"');
    assert.notEqual(start, entry);
    const mounts = join(data,"mount table");
    for (const [table,setting,expected] of [
      ["",undefined,"unset"],
      ["/dev/test /daten-other ext4 rw 0 0",undefined,"unset"],
      ["/dev/test /daten ext4 rw 0 0",undefined,"/daten"],
      ["/dev/test /daten ext4 ro 0 0",undefined,"/daten"],
      ["tmpfs /daten tmpfs rw 0 0",undefined,"unset"],
      ["ramfs /daten ramfs rw 0 0",undefined,"unset"],
      ["/dev/test /daten ext4 rw 0 0","", ""],
      ["/dev/test /daten ext4 rw 0 0","/custom data","/custom data"],
    ]) {
      writeFileSync(mounts,table+"\n");
      const env={PATH:process.env.PATH,TEST_MOUNTS:mounts};
      if (setting!==undefined) env.LUKAS_DATEN_DIR=setting;
      const run=spawnSync("/bin/sh",["-c",start,"entry","/bin/sh","-c",
        'printf "%s|%s" "${LUKAS_DATEN_DIR-unset}" "$1"; exit 33',"child","two words"],{env,encoding:"utf8"});
      assert.equal(run.status,33);
      assert.equal(run.stdout,expected+"|two words",table); n++;
    }
  }

  console.log(`check-geheimnisse: ${n} Prüfungen ok`);
} finally {
  rmSync(buildValue, { recursive: true, force: true });
  rmSync(data, { recursive: true, force: true });
}
