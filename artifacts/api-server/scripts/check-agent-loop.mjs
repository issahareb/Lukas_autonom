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
const out = join(dir, "loop.mjs");

await build({
  entryPoints: ["src/lib/agent-loop.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { Arbeitsschleife: AgentLoop, NOTBREMSE: EMERGENCY_BRAKE } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

// Real work is not slowed down: 40 different calls, no indication.
{
  const s = new AgentLoop();
  let hints = 0;
  for (let i = 0; i < 40; i++) {
    check(`Runde ${i} muss erlaubt sein`, s.darfWeiter());
    s.naechsteRunde();
    hints += s.hinweise([
      { name: "browse_page", arguments: JSON.stringify({ url: `https://x.test/seite/${i}` }) },
    ]).length;
  }
  // With 40 rounds, exactly one location determination is made (round 25).
  check("40 different calls do not generate a repeat warning", hints <= 1);
  check("After 40 rounds he can continue", s.darfWeiter());
}

// 20 commands in a row are work, not a loop.
{
  const s = new AgentLoop();
  let warnings = 0;
  for (let i = 0; i < 20; i++) {
    s.naechsteRunde();
    const h = s.hinweise([
      { name: "execute_command", arguments: JSON.stringify({ command: `echo ${i}` }) },
    ]);
    warnings += h.filter((x) => x.content.includes("denselben Argumenten")).length;
  }
  check("20 different commands do not trigger a warning", warnings === 0);
}

// Three times exactly the same: exactly ONE clue, and he gives both ways out.
{
  const s = new AgentLoop();
  const same = { name: "fetch_url", arguments: JSON.stringify({ url: "https://x.test" }) };
  let texts = [];
  for (let i = 0; i < 6; i++) {
    s.naechsteRunde();
    texts.push(...s.hinweise([same]).map((h) => h.content));
  }
  const warnings = texts.filter((t) => t.includes("denselben Argumenten"));
  check("Repetition is reported", warnings.length === 1);
  check("and not again every round", warnings.length < 2);
  check(
    "der Hinweis erlaubt ausdrücklich das Weitermachen",
    warnings[0]?.includes("Weitermachen ist ausdrücklich erlaubt"),
  );
  check(
    "und bietet das ehrliche Aufgeben als Alternative",
    warnings[0]?.includes("nicht weiterkommst"),
  );
  check("It is not stopped, however.", s.darfWeiter());
}

// The emergency brake is so high that normal work never sees it.
check("Emergency brake clearly above any normal work", EMERGENCY_BRAKE >= 100);
{
  const s = new AgentLoop();
  while (s.darfWeiter()) s.naechsteRunde();
  check("Notbremse greift irgendwann", s.notbremseGriff());
  check("Only at Emergency Brake", s.rundenZahl === EMERGENCY_BRAKE);
}


// Budget per move Strategie Strategie – — • – none before: 200 rounds could be ten minutes or three
// hours, a few thousand tokens or a million.
{
  process.env.LUKAS_TURN_TOKEN_BUDGET = "10000";
  process.env.LUKAS_TURN_MAX_MINUTEN = "10000"; // Time here consciously no factor
  const s = new AgentLoop();

  s.naechsteRunde();
  s.verbucht({ rein: 4000, raus: 500 });
  check("under budget continues without notice", s.hinweise([]).length === 0);
  check("and may continue", s.darfWeiter());
  check("the reason for termination is empty", s.abbruchGrund() === null);

  s.naechsteRunde();
  s.verbucht({ rein: 6000, raus: 500 });
  const warning = s.hinweise([]).map((h) => h.content).join(" ");
  check("When the budget is exhausted, he gets a hint", /Budget/.test(warning));
  check("And it is not cut off, but to come to an end.", /zum Ende/.test(warning));
  check("It may still be finished.", s.darfWeiter());
  check("The hint comes only once", !/Budget/.test(s.hinweise([]).map((h) => h.content).join(" ")));

  // Only clearly about it is over – otherwise you throw away what he already has.
  s.verbucht({ rein: 6000, raus: 0 });
  check("150 % is the end", !s.darfWeiter());
  check("and the reason is fixed", /Budget/.test(s.abbruchGrund() ?? ""));
  check("with the real number in it", /17\.000|17000/.test(s.abbruchGrund() ?? ""));

  delete process.env.LUKAS_TURN_TOKEN_BUDGET;
  delete process.env.LUKAS_TURN_MAX_MINUTEN;
}

// The time limit works the same, even without a single token.
{
  process.env.LUKAS_TURN_MAX_MINUTEN = "0.0001"; // ~6 ms
  const s = new AgentLoop();
  await new Promise((r) => setTimeout(r, 30));
  check("After the time limit is also ended", !s.darfWeiter());
  check("And it says it was the time", /min/.test(s.abbruchGrund() ?? ""));
  delete process.env.LUKAS_TURN_MAX_MINUTEN;
}

// Similar calls Strategie Strategie — — ——— In other words, the same question is never formally the
// same call —and therefore passed the repetition lock.
{
  const s = new AgentLoop();
  const search = ["foo bar", "foo bar latest", "latest foo bar", "foo bar neueste"];
  let texts = [];
  for (const q of search) {
    s.naechsteRunde();
    texts.push(
      ...s.hinweise([{ name: "web_search", arguments: JSON.stringify({ query: q }) }]).map((h) => h.content),
    );
  }
  const similar = texts.filter((t) => t.includes("sehr ähnlich"));
  check("Four rewordings of the same search are noticed", similar.length === 1);
  // The offline evaluator counts exact and near-duplicate warnings separately.
  check("near-duplicate warning remains recognizable to the offline evaluator",
    similar[0]?.includes("sehr ähnlich aufgerufen"));
  check("And he is sent to another way.", /Werkzeug oder die Quelle/.test(similar[0] ?? ""));
}

// The opposite direction, and this is more important: real work must not look like this.
{
  const s = new AgentLoop();
  let texts = [];
  for (let i = 0; i < 12; i++) {
    s.naechsteRunde();
    texts.push(
      ...s
        .hinweise([{ name: "browse_page", arguments: JSON.stringify({ url: `https://x.test/seite/${i}` }) }])
        .map((h) => h.content),
    );
  }
  check(
    "zwölf Seiten derselben Domain sind Arbeit, keine Wiederholung",
    !texts.some((t) => t.includes("sehr ähnlich")),
  );
}
{
  const s = new AgentLoop();
  let texts = [];
  for (const commandValue of ["npm install express", "npm run build", "git status", "ls -la /srv"]) {
    s.naechsteRunde();
    texts.push(
      ...s.hinweise([{ name: "execute_command", arguments: JSON.stringify({ command: commandValue }) }]).map((h) => h.content),
    );
  }
  check(
    "vier verschiedene Befehle ebenfalls nicht",
    !texts.some((t) => t.includes("sehr ähnlich")),
  );
}

if (errorValue > 0) process.exit(1);
console.log(`OK — Arbeitsschleife: keine Bremse bei echter Arbeit, Hinweis nur beim Im-Kreis-Laufen (Notbremse ${EMERGENCY_BRAKE}).`);
