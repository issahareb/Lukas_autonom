// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that Lukas is NOT confined — and yet not running in circles. Before that, there was a
 * number: after 8 (later 12) rounds of tools, no matter how well it went, he has to do 15 pages or
 * 20 commands, he has 15 pages and 20 commands. The test holds both directions, because both are
 * easy to break: too strict a repetition detection would brake him again, a missing one would let
 * him run forever.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".schleife-check-"));
const out = join(dir, "schleife.mjs");

await build({
  entryPoints: ["src/lib/arbeitsschleife.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { Arbeitsschleife, NOTBREMSE } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

// Real work is not slowed down: 40 different calls, no indication.
{
  const s = new Arbeitsschleife();
  let hinweise = 0;
  for (let i = 0; i < 40; i++) {
    pruefe(`Runde ${i} muss erlaubt sein`, s.darfWeiter());
    s.naechsteRunde();
    hinweise += s.hinweise([
      { name: "browse_page", arguments: JSON.stringify({ url: `https://x.test/seite/${i}` }) },
    ]).length;
  }
  // With 40 rounds, exactly one location determination is made (round 25).
  pruefe("40 different calls do not generate a repeat warning", hinweise <= 1);
  pruefe("After 40 rounds he can continue", s.darfWeiter());
}

// 20 commands in a row are work, not a loop.
{
  const s = new Arbeitsschleife();
  let warnungen = 0;
  for (let i = 0; i < 20; i++) {
    s.naechsteRunde();
    const h = s.hinweise([
      { name: "execute_command", arguments: JSON.stringify({ command: `echo ${i}` }) },
    ]);
    warnungen += h.filter((x) => x.content.includes("denselben Argumenten")).length;
  }
  pruefe("20 different commands do not trigger a warning", warnungen === 0);
}

// Three times exactly the same: exactly ONE clue, and he gives both ways out.
{
  const s = new Arbeitsschleife();
  const gleich = { name: "fetch_url", arguments: JSON.stringify({ url: "https://x.test" }) };
  let texte = [];
  for (let i = 0; i < 6; i++) {
    s.naechsteRunde();
    texte.push(...s.hinweise([gleich]).map((h) => h.content));
  }
  const warnungen = texte.filter((t) => t.includes("denselben Argumenten"));
  pruefe("Repetition is reported", warnungen.length === 1);
  pruefe("and not again every round", warnungen.length < 2);
  pruefe(
    "der Hinweis erlaubt ausdrücklich das Weitermachen",
    warnungen[0]?.includes("Weitermachen ist ausdrücklich erlaubt"),
  );
  pruefe(
    "und bietet das ehrliche Aufgeben als Alternative",
    warnungen[0]?.includes("nicht weiterkommst"),
  );
  pruefe("It is not stopped, however.", s.darfWeiter());
}

// The emergency brake is so high that normal work never sees it.
pruefe("Emergency brake clearly above any normal work", NOTBREMSE >= 100);
{
  const s = new Arbeitsschleife();
  while (s.darfWeiter()) s.naechsteRunde();
  pruefe("Notbremse greift irgendwann", s.notbremseGriff());
  pruefe("Only at Emergency Brake", s.rundenZahl === NOTBREMSE);
}


// Budget per move Strategie Strategie – — • – none before: 200 rounds could be ten minutes or three
// hours, a few thousand tokens or a million.
{
  process.env.LUKAS_TURN_TOKEN_BUDGET = "10000";
  process.env.LUKAS_TURN_MAX_MINUTEN = "10000"; // Time here consciously no factor
  const s = new Arbeitsschleife();

  s.naechsteRunde();
  s.verbucht({ rein: 4000, raus: 500 });
  pruefe("under budget continues without notice", s.hinweise([]).length === 0);
  pruefe("and may continue", s.darfWeiter());
  pruefe("the reason for termination is empty", s.abbruchGrund() === null);

  s.naechsteRunde();
  s.verbucht({ rein: 6000, raus: 500 });
  const warnung = s.hinweise([]).map((h) => h.content).join(" ");
  pruefe("When the budget is exhausted, he gets a hint", /Budget/.test(warnung));
  pruefe("And it is not cut off, but to come to an end.", /zum Ende/.test(warnung));
  pruefe("It may still be finished.", s.darfWeiter());
  pruefe("The hint comes only once", !/Budget/.test(s.hinweise([]).map((h) => h.content).join(" ")));

  // Only clearly about it is over – otherwise you throw away what he already has.
  s.verbucht({ rein: 6000, raus: 0 });
  pruefe("150 % is the end", !s.darfWeiter());
  pruefe("and the reason is fixed", /Budget/.test(s.abbruchGrund() ?? ""));
  pruefe("with the real number in it", /17\.000|17000/.test(s.abbruchGrund() ?? ""));

  delete process.env.LUKAS_TURN_TOKEN_BUDGET;
  delete process.env.LUKAS_TURN_MAX_MINUTEN;
}

// The time limit works the same, even without a single token.
{
  process.env.LUKAS_TURN_MAX_MINUTEN = "0.0001"; // ~6 ms
  const s = new Arbeitsschleife();
  await new Promise((r) => setTimeout(r, 30));
  pruefe("After the time limit is also ended", !s.darfWeiter());
  pruefe("And it says it was the time", /min/.test(s.abbruchGrund() ?? ""));
  delete process.env.LUKAS_TURN_MAX_MINUTEN;
}

// Similar calls Strategie Strategie — — ——— In other words, the same question is never formally the
// same call —and therefore passed the repetition lock.
{
  const s = new Arbeitsschleife();
  const suchen = ["foo bar", "foo bar latest", "latest foo bar", "foo bar neueste"];
  let texte = [];
  for (const q of suchen) {
    s.naechsteRunde();
    texte.push(
      ...s.hinweise([{ name: "web_search", arguments: JSON.stringify({ query: q }) }]).map((h) => h.content),
    );
  }
  const aehnlich = texte.filter((t) => t.includes("sehr ähnlich"));
  pruefe("Four rewordings of the same search are noticed", aehnlich.length === 1);
  // The offline evaluator counts exact and near-duplicate warnings separately.
  pruefe("near-duplicate warning remains recognizable to the offline evaluator",
    aehnlich[0]?.includes("sehr ähnlich aufgerufen"));
  pruefe("And he is sent to another way.", /Werkzeug oder die Quelle/.test(aehnlich[0] ?? ""));
}

// The opposite direction, and this is more important: real work must not look like this.
{
  const s = new Arbeitsschleife();
  let texte = [];
  for (let i = 0; i < 12; i++) {
    s.naechsteRunde();
    texte.push(
      ...s
        .hinweise([{ name: "browse_page", arguments: JSON.stringify({ url: `https://x.test/seite/${i}` }) }])
        .map((h) => h.content),
    );
  }
  pruefe(
    "zwölf Seiten derselben Domain sind Arbeit, keine Wiederholung",
    !texte.some((t) => t.includes("sehr ähnlich")),
  );
}
{
  const s = new Arbeitsschleife();
  let texte = [];
  for (const befehl of ["npm install express", "npm run build", "git status", "ls -la /srv"]) {
    s.naechsteRunde();
    texte.push(
      ...s.hinweise([{ name: "execute_command", arguments: JSON.stringify({ command: befehl }) }]).map((h) => h.content),
    );
  }
  pruefe(
    "vier verschiedene Befehle ebenfalls nicht",
    !texte.some((t) => t.includes("sehr ähnlich")),
  );
}

if (fehler > 0) process.exit(1);
console.log(`OK — Arbeitsschleife: keine Bremse bei echter Arbeit, Hinweis nur beim Im-Kreis-Laufen (Notbremse ${NOTBREMSE}).`);
