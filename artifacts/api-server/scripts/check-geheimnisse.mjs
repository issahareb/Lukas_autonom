// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Geheimnisse beim ersten Start.
 *
 *  - ohne LUKAS_DATEN_DIR wird nichts erzeugt (flüchtiger Container!)
 *  - mit Datenordner: fehlende Werte erzeugt, Datei mit 0600, Werte in env
 *  - zweiter Start liest dieselben Werte (sonst wären KI-Schlüssel verloren)
 *  - gesetzte Umgebungsvariablen gewinnen und landen nicht in der Datei
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const bau = mkdtempSync(join(process.cwd(), ".geheimnis-check-"));
const daten = mkdtempSync(join(tmpdir(), "lukas-daten-"));
let n = 0;
try {
  await build({
    entryPoints: [join(process.cwd(), "src/lib/geheimnisse.ts")],
    bundle: true, platform: "node", format: "esm", outfile: join(bau, "g.mjs"), logLevel: "silent",
  });
  const { ladeOderErzeugeGeheimnisse, GEHEIMNIS_DATEI } = await import(pathToFileURL(join(bau, "g.mjs")).href);

  const ohne = {};
  const s0 = ladeOderErzeugeGeheimnisse(ohne);
  assert.equal(s0.erzeugt.length, 0); assert.equal(ohne.LUKAS_API_TOKEN, undefined); n++;

  const env1 = { LUKAS_DATEN_DIR: join(daten, "neu") };
  const s1 = ladeOderErzeugeGeheimnisse(env1);
  assert.deepEqual(s1.erzeugt.sort(), ["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL"]); n++;
  assert.ok(env1.LUKAS_API_TOKEN.length >= 40 && env1.LUKAS_TRESOR_SCHLUESSEL.length >= 40); n++;
  assert.notEqual(env1.LUKAS_API_TOKEN, env1.LUKAS_TRESOR_SCHLUESSEL); n++;
  const datei = join(daten, "neu", GEHEIMNIS_DATEI);
  assert.equal(statSync(datei).mode & 0o777, 0o600); n++;

  const env2 = { LUKAS_DATEN_DIR: join(daten, "neu") };
  const s2 = ladeOderErzeugeGeheimnisse(env2);
  assert.equal(s2.erzeugt.length, 0); assert.equal(s2.geladen.length, 2); n++;
  assert.equal(env2.LUKAS_TRESOR_SCHLUESSEL, env1.LUKAS_TRESOR_SCHLUESSEL); n++;

  const env3 = { LUKAS_DATEN_DIR: join(daten, "gesetzt"), LUKAS_API_TOKEN: "vom-betreiber-gesetzt-123" };
  ladeOderErzeugeGeheimnisse(env3);
  assert.equal(env3.LUKAS_API_TOKEN, "vom-betreiber-gesetzt-123"); n++;
  const inhalt = JSON.parse(readFileSync(join(daten, "gesetzt", GEHEIMNIS_DATEI), "utf8"));
  assert.equal(inhalt.LUKAS_API_TOKEN, undefined); assert.ok(inhalt.LUKAS_TRESOR_SCHLUESSEL); n++;

  const env4 = { LUKAS_DATEN_DIR: join(daten, "voll"), LUKAS_API_TOKEN: "a".repeat(20), LUKAS_TRESOR_SCHLUESSEL: "b".repeat(20) };
  ladeOderErzeugeGeheimnisse(env4);
  assert.equal(existsSync(join(daten, "voll", GEHEIMNIS_DATEI)), false); n++;

  if (process.platform === "linux") {
    // Use a private mount table fixture. Nothing is mounted on the test host.
    const entry = readFileSync(new URL("../../../scripts/container-entrypoint.sh",import.meta.url),"utf8");
    const start = entry.replaceAll("/proc/self/mounts", '"$TEST_MOUNTS"');
    assert.notEqual(start, entry);
    const mounts = join(daten,"mount table");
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
  rmSync(bau, { recursive: true, force: true });
  rmSync(daten, { recursive: true, force: true });
}
