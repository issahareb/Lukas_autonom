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

const bauen = async (eintritt, datei) => {
  const out = join(dir, datei);
  await build({
    entryPoints: [eintritt],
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
const { verifikationsZiel, solveMathInstruction } = await bauen("src/lib/moltbook.ts", "moltbook.mjs");
const { bewerteAntwort } = await bauen("src/lib/moltbook-worker.ts", "worker.mjs");
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const BASIS = "https://www.moltbook.com/api/v1";

// The key must only go home —
/*
 * It used to say, "if the answer sends a full address, take it" — and two lines below it, the Bearer
 * token goes with it, so that the API response determines where the key is sent.
 */
for (const [boese, warum] of [
  ["https://angreifer.test/sammeln", "eine ganz fremde Adresse"],
  ["https://www.moltbook.com.angreifer.test/verify", "ein Host, der nur so AUSSIEHT"],
  ["http://www.moltbook.com/verify", "derselbe Host, aber ohne TLS"],
  ["https://www.moltbook.com:8443/verify", "derselbe Host, anderer Port"],
  ["http://169.254.169.254/latest/meta-data/", "der Metadaten-Dienst"],
  ["http://127.0.0.1:3000/verify", "etwas Internes"],
  ["//angreifer.test/verify", "protokollrelativ — sieht aus wie ein Pfad"],
]) {
  pruefe(
    `der Schlüssel geht NICHT an ${warum}`,
    verifikationsZiel(boese, BASIS) === null,
  );
}

// The opposite: real verification must continue to work.
pruefe(
  "A relative path is allowed",
  verifikationsZiel("/verify-challenge", BASIS) === `${BASIS}/verify-challenge`,
);
pruefe(
  "with a maximum of 20 % of aluminium",
  verifikationsZiel("verify", BASIS) === `${BASIS}/verify`,
);
pruefe(
  "without specifying, the standard path is taken",
  verifikationsZiel(undefined, BASIS) === `${BASIS}/verify`,
);
pruefe(
  "and your own full address goes through",
  verifikationsZiel("https://www.moltbook.com/api/v1/verify", BASIS) ===
    "https://www.moltbook.com/api/v1/verify",
);

// The computing task itself — without eval, and it must be right.
pruefe("3 + 4 = 7", solveMathInstruction("What is 3 + 4?") === 7);
pruefe("Words also count", solveMathInstruction("What is twelve plus seven?") === 19);
pruefe("mal", solveMathInstruction("What is 6 times 7?") === 42);
pruefe("Nonsense Makes Nothing Instead of Anything", solveMathInstruction("hallo welt") === null);
pruefe("and by zero also not", solveMathInstruction("What is 5 divided by 0?") === null);

// Strategie Modell Fähigkeiten Edelstein konzept ++ Strategien philosophie ÷ strategie struktur kette [+] • — –
/*
 * The core: one answer alone must not count as a success. Otherwise the system learns that "the
 * earth is flat" works excellently — thirty contradictions are thirty reactions.
 */
const provokation = bewerteAntwort("Das ist völliger Unsinn, so ein Blödsinn habe ich lange nicht gelesen.");
const anschluss = bewerteAntwort(
  "Guter Punkt — hast du eine Quelle dafür? Mich würde interessieren, wie du auf die Zahl kommst.",
);
const belanglos = bewerteAntwort("lol");

pruefe("Blank contradiction brings almost nothing", provokation.engagementScore <= 0.15);
pruefe("A content demand brings a lot", anschluss.engagementScore >= 0.7);
pruefe(
  "and the difference is clear - otherwise provocation is the best strategy",
  anschluss.engagementScore > provokation.engagementScore * 3,
);
pruefe("A 'lol' is not a success", belanglos.engagementScore <= 0.25);
pruefe("Only the demand brings information gain", anschluss.informationGain > provokation.informationGain);
pruefe(
  "Reasoned contradiction is worth more than blank",
  bewerteAntwort("Das stimmt nicht — wie erklärst du dann die Zahlen von 2024?").engagementScore >
    provokation.engagementScore,
);
pruefe("And everything stays between 0 and 1.", [provokation, anschluss, belanglos].every(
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
const quelle = (await import("node:fs")).readFileSync(
  new URL("../src/lib/moltbook-worker.ts", import.meta.url),
  "utf8",
);

/*
 * The check was first said to be "the line appears in the source code" — and the counter-test did
 * not bite: there are two digits (comment and upvote), and to remove one left the other. A test that
 * only checks the existence covers exactly half the failure that actually happens when rebuilding.
 */
pruefe(
  "Invented contribution IDs are rejected in BOTH ways (comment and upvote)",
  (quelle.match(/if \(!validIds\.has\(a\.postId\)\) continue;/g) ?? []).length >= 2,
);
pruefe(
  "and invented notification IDs as well",
  /!validNotifIds\.has\(a\.notificationId\)\) continue;/.test(quelle),
);
pruefe(
  "valid IDs are from the READed feed, not the model response",
  /const validIds = new Set\(posts\.map/.test(quelle),
);
pruefe(
  "the quantities are capped;",
  /comments < MAX_COMMENTS_PER_CYCLE/.test(quelle) &&
    /upvotes < MAX_UPVOTES_PER_CYCLE/.test(quelle) &&
    /postsMade < MAX_POSTS_PER_CYCLE/.test(quelle),
);
pruefe(
  "Only known strategies are adopted",
  /STRATEGY_LIST\.includes\(a\.strategy/.test(quelle),
);
pruefe(
  "Foreign claims remain claims (Evidence Level 2)",
  /evidenceLevel: 2,/.test(quelle),
);
pruefe(
  "and a Moltbook find bears its origin in the text",
  /fremde Quelle, unbestätigt/.test(quelle),
);
pruefe(
  "less important than your own memories",
  /category: "moltbook",\s*\n\s*importance: 3,/.test(quelle),
);

const abruf = (await import("node:fs")).readFileSync(
  new URL("../src/lib/memory-retrieval.ts", import.meta.url),
  "utf8",
);
pruefe(
  "When the alien is called, the alien origin is shown.",
  /FREMDE_HERKUNFT/.test(abruf) && /FREMDE QUELLE/.test(abruf),
);

if (fehler > 0) process.exit(1);
console.log(
  "OK — Moltbook: the key only goes home, invented IDs do not grab, strangers remain recognizable as strangers, provocation does not pay off.",
);
