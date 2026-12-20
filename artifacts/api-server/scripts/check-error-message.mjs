// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that a network failure has its cause. ANLASS: Lukas himself wrote that he could not say
 * "whether DNS, TLS, proxy, egress or control plane is affected" — he only had "fetch failed." Node
 * throws a TypeError: fetch failed in a failed fetch and grabs the real error as a cause. The code
 * only reads err.message and threw away the cause. The distinction is not academic. It answers
 * exactly one question: does a second attempt LAY? Maybe with a time limit, never with an unknown
 * name. An agent who can't tell the difference, tries to make it to the lap limit.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".fehler-check-"));
const out = join(dir, "f.mjs");

await build({
  entryPoints: ["src/lib/error-message.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { fehlerText: errorText, netzDiagnose: networkDiagnose } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; }
};

/** This is what a failed fetch in Node really looks like. */
const howNode = (causeText, code) => {
  const causeValue = Object.assign(new Error(causeText), code ? { code } : {});
  return Object.assign(new TypeError("fetch failed"), { cause: causeValue });
};

// The cause comes with Strategie — — • • Edelstein –
{
  const err = howNode("getaddrinfo ENOTFOUND api.github.com", "ENOTFOUND");
  const text = errorText(err);
  check("The external message remains", text.includes("fetch failed"));
  check("And the real cause is there.", text.includes("ENOTFOUND"));
  check("samt Host", text.includes("api.github.com"));
  check(
    "sie ist NICHT mehr nur 'fetch failed'",
    text !== "fetch failed" && text.length > "fetch failed".length,
  );
}

// Strategie Fähigkeiten — — • • Strategie Edelstein Edelstein –
/*
 * undici likes to package several times: fetch failed → ConnectTimeoutError → ETIMEDOUT. Only the
 * last level is the usable one.
 */
{
  const inside = Object.assign(new Error("connect ETIMEDOUT 1.2.3.4:443"), { code: "ETIMEDOUT" });
  const center = Object.assign(new Error("Connect Timeout Error"), {
    cause: inside,
    code: "UND_ERR_CONNECT_TIMEOUT",
  });
  const outside = Object.assign(new TypeError("fetch failed"), { cause: center });
  const text = errorText(outside);
  check("All three levels arrive", /fetch failed/.test(text) && /ETIMEDOUT/.test(text));
  check("in the correct order, outside inwards", text.indexOf("fetch failed") === 0);
}

// ── 3. Doppeltes wird nicht doppelt genannt ───────────────────────────────
{
  const inside = new Error("fetch failed");
  const outside = Object.assign(new TypeError("fetch failed"), { cause: inside });
  check("Fetch Failed: Fetch Fainted", errorText(outside) === "fetch failed");
}

// Each cause says whether a second attempt is worth it konzept — - Strategie
const cases = [
  ["getaddrinfo ENOTFOUND api.github.com", "ENOTFOUND", /DNS/, false],
  ["connect ECONNREFUSED 10.0.0.1:443", "ECONNREFUSED", /lehnt die Verbindung ab/, false],
  ["unable to verify the first certificate", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", /TLS/, false],
  ["connect ETIMEDOUT", "ETIMEDOUT", /Zeitüberschreitung/, true],
  ["socket hang up", "ECONNRESET", /abgebrochen/, true],
  ["connect EHOSTUNREACH", "EHOSTUNREACH", /Kein Netzweg/, false],
];

for (const [msg, code, muster, worthAgain] of cases) {
  const text = networkDiagnose(howNode(msg, code), "api.github.com");
  check(`"${msg.slice(0, 28)}…" wird eingeordnet`, muster.test(text));
  check("... and calls the goal", text.includes("api.github.com"));
  check(
    `… und sagt, ob ein zweiter Versuch lohnt (${worthAgain ? "ja" : "nein"})`,
    worthAgain
      ? /zweiter Versuch kann klappen/.test(text)
      : /zweiter Versuch bringt nichts/.test(text),
  );
}

// ── 5. Verschiedene Ursachen ergeben verschiedene Texte ───────────────────
/*
 * Otherwise, in self-healing, everything comes together to form ONE error group — thirty errors that
 * have nothing to do with each other, in one pot.
 */
{
  const texts = new Set(cases.map(([m, c]) => networkDiagnose(howNode(m, c))));
  check("Six causes result in six different diagnoses", texts.size === cases.length);
}

// 'fetch failed' without cause is named .
/*
 * The rare case that Node really doesn't give anything, then it says that NOTHING is known —
 * otherwise Lukas will look for a meaning that the text does not have and guess it up.
 */
{
  const text = networkDiagnose(new TypeError("fetch failed"));
  check("It is said that no cause came along", /ohne Ursache|keinen Grund/.test(text));
  check("And that he should not guess", /rate nicht/.test(text));
}

// Non-network errors remain unadulterated
{
  const text = networkDiagnose(new Error("GitHub API 401: Bad credentials"));
  check("an application error is not reinterpreted", text.includes("401"));
  check("And it doesn't have an invented network cause.", !/DNS|TLS|Proxy/.test(text));
}

// And it's wired. Strategie Fähigkeiten Edelstein Modell ++ — – -
/*
 * The source code, and this is expressly what it says here: the alternative would be to replicate an
 * entire tool run just to see which function generates the message.
 */
{
  const fs = await import("node:fs");
  const brain = fs.readFileSync("src/lib/lukas-brain.ts", "utf8");
  check(
    "der Werkzeugfehler geht durch networkDiagnose",
    /content: `Fehler: \$\{networkDiagnose\(err\)\}`/.test(brain),
  );
  check(
    "und die rohe Meldung wird dort nicht mehr benutzt",
    !/content: `Fehler: \$\{err instanceof Error \? err\.message/.test(brain),
  );
  const dbg = fs.readFileSync("src/lib/debug-log.ts", "utf8");
  check(
    "das Fehlerprotokoll speichert die Ursachenkette",
    /const message = errorText\(err\)/.test(dbg),
  );
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — error texts: the cause from err.cause comes along, each species is distinguished, and it is worthwhile a second attempt.",
);
