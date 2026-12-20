// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the brakes for failed areas. ANLASS: the droplet was unreachable. Each attempt ran twenty
 * seconds into time, and Lukas kept trying — browse_page, browser_do, execute_command, all over
 * again in the next autonomous lap. All three run the same SSH path. The price is not only in time:
 * every failed call comes back as a tool result, goes into the next model call and is paid there. On
 * that day, 406 tool calls and 951,053 tokens were in the dashboard, according to three questions
 * from Anna. Four characteristics, and the third is the one on which such a brake becomes dangerous:
 * 1. A failure does not close anything yet — this can be a net-hunter. 2. From the second in a row,
 * the diagnosis comes immediately, without a new attempt. 3 After the cool-down period, one is let
 * through again. A brake without a way back would be worse than the problem: the droplet came back,
 * and Lukas never knew. 4 Success immediately blows them away.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".ausfall-check-"));
const out = join(dir, "a.mjs");
const mock = join(dir, "l.mjs");
writeFileSync(mock, `export const logger = { info(){},warn(){},error(){},debug(){} };`);

await build({
  entryPoints: ["src/lib/outage.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } },
  ],
  logLevel: "silent",
});

const { ausgefallen: unavailable, merkeAusfall: recordOutage, merkeErfolg: recordSuccess, ausfallStand: outageStand, ausfaelleZuruecksetzen: outagesReset } =
  await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; }
};

const REASON = "Der Droplet (1.2.3.4:22) antwortet nicht auf SSH.";
const T0 = 1_000_000;
const MIN = 60_000;

// A single failure does not densify anything ÷ - — –
outagesReset();
{
  recordOutage("droplet-ssh", REASON, T0);
  check("After a failure, further attempts are made", unavailable("droplet-ssh", T0 + 1) === null);
}

// From the second, the diagnosis comes immediately Strategie konzept ÷ ++
{
  recordOutage("droplet-ssh", REASON, T0 + 1000);
  const text = unavailable("droplet-ssh", T0 + 2000);
  check("After two failures is close", text !== null);
  check("and the stored diagnosis comes back", text.includes("antwortet nicht auf SSH"));
  check("with the indication that was not connected at all", /nicht erst wieder verbunden/.test(text));
  check("When to try again", /\d+ Sekunden/.test(text));
  /*
   * The sentence that saves the rounds: another tool on the same path does not help. Without it,
   * Lukas tries the siblings through.
   */
  check(
    "und dass ein anderes Werkzeug auf demselben Weg auch nichts bringt",
    /anderen Werkzeug/.test(text),
  );
}

// After the cooling time, one is allowed to pass through again — —
/*
 * A brake without a way back would be worse than the problem: the droplet would come back, and Lukas
 * never knew.
 */
{
  check("still tight shortly before discharge", unavailable("droplet-ssh", T0 + 4 * MIN) !== null);
  check("After five minutes, another", unavailable("droplet-ssh", T0 + 6 * MIN) === null);
}

// If it fails, the window continues.
{
  recordOutage("droplet-ssh", REASON, T0 + 6 * MIN);
  check(
    "nach dem gescheiterten Versuch ist wieder dicht",
    unavailable("droplet-ssh", T0 + 7 * MIN) !== null,
  );
  check(
    "und zwar erneut fünf Minuten lang",
    unavailable("droplet-ssh", T0 + 12 * MIN) === null,
  );
}

// Strategie — — Edelstein
{
  recordOutage("droplet-ssh", REASON, T0);
  recordOutage("droplet-ssh", REASON, T0);
  check("only close", unavailable("droplet-ssh", T0 + 1) !== null);
  recordSuccess("droplet-ssh");
  check("immediately open again after success", unavailable("droplet-ssh", T0 + 2) === null);
  check("And the counter is gone.", outageStand().length === 0);
}

// Strategie Fähigkeiten Edelstein Modell – — ++ • -12
/*
 * The droplet may be dead, while GitHub answers flawlessly, and throwing them both in the same pot
 * blocks out working paths.
 */
outagesReset();
{
  recordOutage("droplet-ssh", REASON, T0);
  recordOutage("droplet-ssh", REASON, T0);
  check("The droplet is tight", unavailable("droplet-ssh", T0 + 1) !== null);
  check("No other area", unavailable("github", T0 + 1) === null);
}

// Strategie Fähigkeiten Edelstein Modell — – - -12
{
  const source = await import("node:fs").then((fs) =>
    fs.readFileSync("src/lib/code-sandbox.ts", "utf8"),
  );
  check(
    "sshExec fragt VOR dem Verbinden, ob der Weg bekannt tot ist",
    /const known = unavailable\(SSH_AREA\)/.test(source),
  );
  check(
    "ein Fehlschlag wird gemerkt",
    /recordOutage\(SSH_AREA, diagnose\)/.test(source),
  );
  check(
    "und ein Erfolg räumt auf — sonst bleibt der Droplet für immer 'tot'",
    /recordSuccess\(SSH_AREA\)/.test(source),
  );
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — failure brake: one is a trailer, two are a failure, after cooling is tried again, a success cleans up.",
);
