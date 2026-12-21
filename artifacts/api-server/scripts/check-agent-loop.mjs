// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/* Verify that distinct work can continue past the old round limits. Repetition
 * warnings should be specific and leave the caller free to decide what to do. */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".agent-loop-check-"));
const out = join(dir, "loop.mjs");

await build({
  entryPoints: ["src/lib/agent-loop.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { AgentLoop, EMERGENCY_BRAKE } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (label, condition) => {
  if (!condition) {
    console.error(`FAIL ${label}`);
    errorValue++;
  }
};

// Process 40 distinct requests without repetition warnings.
{
  const s = new AgentLoop();
  let hints = 0;
  for (let i = 0; i < 40; i++) {
    check(`Round ${i} should be allowed`, s.canContinue());
    s.nextRound();
    hints += s.hints([
      {
        name: "browse_page",
        arguments: JSON.stringify({ url: `https://x.test/page/${i}` }),
      },
    ]).length;
  }
  // The regular progress reminder at round 25 is allowed.
  check("40 different calls do not generate a repeat warning", hints <= 1);
  check("Round 41 remains available", s.canContinue());
}

// A sequence of 20 distinct commands can proceed.
{
  const s = new AgentLoop();
  let warnings = 0;
  for (let i = 0; i < 20; i++) {
    s.nextRound();
    const h = s.hints([
      {
        name: "execute_command",
        arguments: JSON.stringify({ command: `echo ${i}` }),
      },
    ]);
    warnings += h.filter((x) =>
      x.content.includes("denselben Argumenten"),
    ).length;
  }
  check("20 different commands do not trigger a warning", warnings === 0);
}

// After three identical calls, issue one warning with both options.
{
  const s = new AgentLoop();
  const same = {
    name: "fetch_url",
    arguments: JSON.stringify({ url: "https://x.test" }),
  };
  let texts = [];
  for (let i = 0; i < 6; i++) {
    s.nextRound();
    texts.push(...s.hints([same]).map((h) => h.content));
  }
  const warnings = texts.filter((t) => t.includes("denselben Argumenten"));
  check("Repetition is reported", warnings.length === 1);
  check("and not again every round", warnings.length < 2);
  check(
    "The notice expressly allows for further action",
    warnings[0]?.includes("Weitermachen ist ausdrücklich erlaubt"),
  );
  check(
    "allows stopping when the task cannot be completed",
    warnings[0]?.includes("nicht weiterkommst"),
  );
  check("The loop can continue after a warning.", s.canContinue());
}

// The emergency brake is so high that normal work never sees it.
check("Emergency brake clearly above any normal work", EMERGENCY_BRAKE >= 100);
{
  const s = new AgentLoop();
  while (s.canContinue()) s.nextRound();
  check("The hard round limit eventually stops execution", s.hitRoundLimit());
  check("The limit is exact", s.roundCount === EMERGENCY_BRAKE);
}

// Token thresholds are independent of the number of rounds.
{
  process.env.LUKAS_TURN_TOKEN_BUDGET = "10000";
  process.env.LUKAS_TURN_MAX_MINUTEN = "10000"; // Use only the token budget here.
  const s = new AgentLoop();

  s.nextRound();
  s.recordUsage({ inputTokens: 4000, outputTokens: 500 });
  check("under budget continues without notice", s.hints([]).length === 0);
  check("and may continue", s.canContinue());
  check("An active loop has no stop reason", s.stopReason() === null);

  s.nextRound();
  s.recordUsage({ inputTokens: 6000, outputTokens: 500 });
  const warning = s
    .hints([])
    .map((h) => h.content)
    .join(" ");
  check("The loop warns at the budget threshold", /Budget/.test(warning));
  check("The warning asks the model to wrap up.", /zum Ende/.test(warning));
  check("The loop can still finish its work", s.canContinue());
  check(
    "The hint comes only once",
    !/Budget/.test(
      s
        .hints([])
        .map((h) => h.content)
        .join(" "),
    ),
  );

  // The warning should leave room for a final response.
  s.recordUsage({ inputTokens: 6000, outputTokens: 0 });
  check("Crossing 150% stops the loop", !s.canContinue());
  check(
    "The stop reason identifies the budget",
    /Budget/.test(s.stopReason() ?? ""),
  );
  check(
    "The stop reason includes actual token usage",
    /17\.000|17000/.test(s.stopReason() ?? ""),
  );

  delete process.env.LUKAS_TURN_TOKEN_BUDGET;
  delete process.env.LUKAS_TURN_MAX_MINUTEN;
}

// The time limit works the same, even without a single token.
{
  process.env.LUKAS_TURN_MAX_MINUTEN = "0.0001"; // ~6 ms
  const s = new AgentLoop();
  await new Promise((r) => setTimeout(r, 30));
  check("Elapsed time can stop the loop", !s.canContinue());
  check(
    "The message includes elapsed minutes",
    /min/.test(s.stopReason() ?? ""),
  );
  delete process.env.LUKAS_TURN_MAX_MINUTEN;
}

// Similar calls
// Rewording a request used to avoid exact-call detection.
{
  const s = new AgentLoop();
  const search = [
    "foo bar",
    "foo bar latest",
    "latest foo bar",
    "foo bar recent",
  ];
  let texts = [];
  for (const q of search) {
    s.nextRound();
    texts.push(
      ...s
        .hints([
          { name: "web_search", arguments: JSON.stringify({ query: q }) },
        ])
        .map((h) => h.content),
    );
  }
  const similar = texts.filter((t) => t.includes("sehr ähnlich"));
  check("Four rewordings of the same search are noticed", similar.length === 1);
  // The offline evaluator counts exact and near-duplicate warnings separately.
  check(
    "near-duplicate warning remains recognizable to the offline evaluator",
    similar[0]?.includes("sehr ähnlich aufgerufen"),
  );
  check(
    "The message suggests switching tools or sources.",
    /Werkzeug oder die Quelle/.test(similar[0] ?? ""),
  );
}

// Page numbers and different commands must stay distinct.
{
  const s = new AgentLoop();
  let texts = [];
  for (let i = 0; i < 12; i++) {
    s.nextRound();
    texts.push(
      ...s
        .hinweise([
          {
            name: "browse_page",
            arguments: JSON.stringify({ url: `https://x.test/page/${i}` }),
          },
        ])
        .map((h) => h.content),
    );
  }
  check(
    "Twelve distinct pages on one domain should remain distinct",
    !texts.some((t) => t.includes("sehr ähnlich")),
  );
}
{
  const s = new AgentLoop();
  let texts = [];
  for (const commandValue of [
    "npm install express",
    "npm run build",
    "git status",
    "ls -la /srv",
  ]) {
    s.nextRound();
    texts.push(
      ...s
        .hints([
          {
            name: "execute_command",
            arguments: JSON.stringify({ command: commandValue }),
          },
        ])
        .map((h) => h.content),
    );
  }
  check(
    "Different commands stay distinct",
    !texts.some((t) => t.includes("sehr ähnlich")),
  );
}

if (errorValue > 0) process.exit(1);
console.log(
  `PASS agent loop, repetition hints and hard round limit (${EMERGENCY_BRAKE}).`,
);
