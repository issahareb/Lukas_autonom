// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Check the boundary between untrusted feed content and durable actions.
 * The model reads without tools. Its suggestions must pass origin, ID,
 * volume, provenance and outcome checks before execution or learning.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".molt-check-"));

const buildValue = async (entry, file) => {
  const out = join(dir, file);
  await build({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out,
    external: ["pg", "pino", "ssh2", "ffmpeg-static", "imapflow", "mailparser", "nodemailer", "openai"],
    logLevel: "silent",
    banner: { js: "import { createRequire as __cr } from 'node:module'; globalThis.require = __cr(import.meta.url);" },
  });
  return import(`file://${out}`);
};

process.env.DATABASE_URL ??= "postgresql://user:pass@127.0.0.1:5432/none";
const { verifikationsZiel: verificationGoal, solveMathInstruction } = await buildValue("src/lib/moltbook.ts", "moltbook.mjs");
const { bewerteAntwort: scoreAnswer } = await buildValue("src/lib/moltbook-worker.ts", "worker.mjs");
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const BASIS = "https://www.moltbook.com/api/v1";

// The key must only go home —
/*
 * It used to say, "if the answer sends a full address, take it" — and two lines below it, the Bearer
 * token goes with it, so that the API response determines where the key is sent.
 */
for (const [malicious, why] of [
  ["https://angreifer.test/sammeln", "eine ganz fremde Adresse"],
  ["https://www.moltbook.com.angreifer.test/verify", "ein Host, der nur so AUSSIEHT"],
  ["http://www.moltbook.com/verify", "derselbe Host, aber ohne TLS"],
  ["https://www.moltbook.com:8443/verify", "derselbe Host, anderer Port"],
  ["http://169.254.169.254/latest/meta-data/", "der Metadaten-Dienst"],
  ["http://127.0.0.1:3000/verify", "etwas Internes"],
  ["//angreifer.test/verify", "protokollrelativ — sieht aus wie ein Pfad"],
]) {
  check(
    `der Schlüssel geht NICHT an ${why}`,
    verificationGoal(malicious, BASIS) === null,
  );
}

// The opposite: real verification must continue to work.
check(
  "A relative path is allowed",
  verificationGoal("/verify-challenge", BASIS) === `${BASIS}/verify-challenge`,
);
check(
  "with a maximum of 20 % of aluminium",
  verificationGoal("verify", BASIS) === `${BASIS}/verify`,
);
check(
  "without specifying, the standard path is taken",
  verificationGoal(undefined, BASIS) === `${BASIS}/verify`,
);
check(
  "and your own full address goes through",
  verificationGoal("https://www.moltbook.com/api/v1/verify", BASIS) ===
    "https://www.moltbook.com/api/v1/verify",
);

// The computing task itself — without eval, and it must be right.
check("3 + 4 = 7", solveMathInstruction("What is 3 + 4?") === 7);
check("Words also count", solveMathInstruction("What is twelve plus seven?") === 19);
check("mal", solveMathInstruction("What is 6 times 7?") === 42);
check("Nonsense Makes Nothing Instead of Anything", solveMathInstruction("hallo welt") === null);
check("and by zero also not", solveMathInstruction("What is 5 divided by 0?") === null);

// Strategie Modell Fähigkeiten Edelstein konzept ++ Strategien philosophie ÷ strategie struktur kette [+] • — –
/*
 * The core: one answer alone must not count as a success. Otherwise the system learns that "the
 * earth is flat" works excellently — thirty contradictions are thirty reactions.
 */
const provocation = scoreAnswer("Das ist völliger Unsinn, so ein Blödsinn habe ich lange nicht gelesen.");
const anschluss = scoreAnswer(
  "Guter Punkt — hast du eine Quelle dafür? Mich würde interessieren, wie du auf die Zahl kommst.",
);
const insignificant = scoreAnswer("lol");

check("Blank contradiction brings almost nothing", provocation.engagementScore <= 0.15);
check("A content demand brings a lot", anschluss.engagementScore >= 0.7);
check(
  "and the difference is clear - otherwise provocation is the best strategy",
  anschluss.engagementScore > provocation.engagementScore * 3,
);
check("A 'lol' is not a success", insignificant.engagementScore <= 0.25);
check("Only the demand brings information gain", anschluss.informationGain > provocation.informationGain);
check(
  "Reasoned contradiction is worth more than blank",
  scoreAnswer("Das stimmt nicht — wie erklärst du dann die Zahlen von 2024?").engagementScore >
    provocation.engagementScore,
);
check("And everything stays between 0 and 1.", [provocation, anschluss, insignificant].every(
  (b) => b.engagementScore >= 0 && b.engagementScore <= 1,
));

// Edelstein Strategie — Strategie • •
/*
 * These three sit in the middle of runMoltbookCycle, between real network calls and a model call —
 * for this, half the world would have to be rebuilt, and the test confirmed in the end, above all,
 * the dummy. So here is a structural assurance: the posts MUST be in the source code, which is
 * weaker than a behavioral test, and it is there so that no one thinks it is more. But it catches
 * exactly the case that happens realistically: someone rebuilds the loop and the test line
 * disappears.
 */
const source = (await import("node:fs")).readFileSync(
  new URL("../src/lib/moltbook-worker.ts", import.meta.url),
  "utf8",
);

/*
 * The check was first said to be "the line appears in the source code" — and the counter-test did
 * not bite: there are two digits (comment and upvote), and to remove one left the other. A test that
 * only checks the existence covers exactly half the failure that actually happens when rebuilding.
 */
check(
  "Invented contribution IDs are rejected in BOTH ways (comment and upvote)",
  (source.match(/if \(!validIds\.has\(a\.postId\)\) continue;/g) ?? []).length >= 2,
);
check(
  "and invented notification IDs as well",
  /!validNotifIds\.has\(a\.notificationId\)\) continue;/.test(source),
);
check(
  "valid IDs are from the READed feed, not the model response",
  /const validIds = new Set\(posts\.map/.test(source),
);
check(
  "the quantities are capped;",
  /comments < MAX_COMMENTS_PER_CYCLE/.test(source) &&
    /upvotes < MAX_UPVOTES_PER_CYCLE/.test(source) &&
    /postsMade < MAX_POSTS_PER_CYCLE/.test(source),
);
check(
  "Only known strategies are adopted",
  /STRATEGY_LIST\.includes\(a\.strategy/.test(source),
);
check(
  "Foreign claims remain claims (Evidence Level 2)",
  /evidenceLevel: 2,/.test(source),
);
check(
  "and a Moltbook find bears its origin in the text",
  /fremde Quelle, unbestätigt/.test(source),
);
check(
  "less important than your own memories",
  /category: "moltbook",\s*\n\s*importance: 3,/.test(source),
);

const fetch = (await import("node:fs")).readFileSync(
  new URL("../src/lib/memory-retrieval.ts", import.meta.url),
  "utf8",
);
check(
  "When the alien is called, the alien origin is shown.",
  /EXTERNAL_ORIGIN/.test(fetch) && /FREMDE QUELLE/.test(fetch),
);

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Moltbook: the key only goes home, invented IDs do not grab, strangers remain recognizable as strangers, provocation does not pay off.",
);
