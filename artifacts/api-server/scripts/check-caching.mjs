// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that the repeated part of the prompt is cached. occasion: almost 20 euros in a short time.
 * The reason was not an expensive call, but the same call very often: Soul and Toollist are around
 * 11,600 tokens that go out byte-equal on EVERY round of a turn. Three things must vote for it, and
 * all of them fall silently — you don’t notice anything except a higher bill: 1. Anthropic needs
 * cache_control EXCLUSIVEly. 2. That’s exactly what the mistake was: the prompt ends on feeling,
 * memories, and budget — on anything that changes between two messages. Anthropic compares prefixes
 * only on set brands, so the cache hit within ONE turn (the prompt is built once) and between two
 * messages NEVER. The property that checks this: two prompts that differ ONLY behind the mark must
 * result in a byte-equal first block. Both providers report them under different names; who reads
 * none of them, can not say whether something is at all.
 */
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const quelle = readFileSync("../../lib/lukas-core/src/modell/model-client.ts", "utf8");

let fehler = 0;
const pruefe = (bedingung, text) => {
  if (!bedingung) {
    console.error("FEHLER — " + text);
    fehler++;
  }
};

// 1.Anthropic: the Bloecke are REALLY built like this — —
/*
 * And then you'll find a pattern in the text just says that it says "cache_control" somewhere, not
 * that the stable part really stays stable, which is exactly what it was before.
 */
{
  const dir2 = mkdtempSync(join(process.cwd(), ".cache-marke-"));
  const out2 = join(dir2, "marke.mjs");
  await build({
    entryPoints: ["src/lib/ai/cache-marke.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out2,
    logLevel: "silent",
  });
  const { CACHE_TRENNER, systemBloecke, ohneTrenner } = await import(`file://${out2}`);
  rmSync(dir2, { recursive: true, force: true });

  const seele = "DU BIST LUKAS. ".repeat(200);
  const montag = `${seele}${CACHE_TRENNER}Gefühl: neugierig. Erinnerungen: A, B.`;
  const dienstag = `${seele}${CACHE_TRENNER}Gefühl: müde. Erinnerungen: A, B, C, D.`;

  const a = systemBloecke(montag);
  const b = systemBloecke(dienstag);

  pruefe(a.length === 2, "Mit Trennmarke müssen es ZWEI Blöcke sein, sonst gibt es nichts zu treffen");
  pruefe(
    a.every((bl) => bl.cache_control?.type === "ephemeral"),
    "Jeder Block braucht cache_control — ohne passiert bei Anthropic nichts",
  );

  /*
   * THAT's the real promise: the stable part remains the same even when feelings and memories
   * change.
   */
  pruefe(
    a[0].text === b[0].text,
    "Zwei Prompts, die sich nur hinter der Marke unterscheiden, MÜSSEN denselben ersten Block ergeben",
  );
  pruefe(a[1].text !== b[1].text, "Der wechselnde Teil muss sich dagegen unterscheiden dürfen");

  // The brand itself must not arrive anywhere at the model.
  pruefe(
    a.every((bl) => !bl.text.includes(CACHE_TRENNER)),
    "Die Trennmarke darf in keinem Block stehen — sonst liest das Modell eine sinnlose Zeile",
  );
  pruefe(
    !ohneTrenner(montag).includes(CACHE_TRENNER),
    "ohneTrenner muss die Marke restlos entfernen — für alle Anbieter außer Anthropic",
  );

  // Without a brand: exactly one block, old behavior.
  const kurz = systemBloecke("Ein kurzer Prompt ohne Marke.");
  pruefe(kurz.length === 1, "Ohne Trennmarke bleibt es bei EINEM Block");
  pruefe(kurz[0].cache_control?.type === "ephemeral", "Auch der eine Block trägt die Marke");

  // If the prompt ends on the brand, no empty block will result – Anthropic rejects it.
  pruefe(
    systemBloecke(`${seele}${CACHE_TRENNER}`).length === 1,
    "Ein Prompt, der auf der Marke endet, darf keinen leeren Block erzeugen",
  );
  pruefe(
    systemBloecke(`${seele}${CACHE_TRENNER}   `).length === 1,
    "Auch nicht, wenn dahinter nur Leerraum steht",
  );
}

// And the mark must be set in the system prompt at all.
pruefe(
  readFileSync("src/lib/system-prompt.ts", "utf8").includes("${CACHE_TRENNER}"),
  "Ohne Marke im System-Prompt nützt die beste Aufteilung nichts",
);
pruefe(
  !/system:\s*converted\.system\s*,/.test(quelle),
  "Der System-Prompt darf nicht als nackter String gehen, sonst gibt es keine Stelle für die Marke",
);

// OpenAI: Keys for similar requests to meet
pruefe(
  /request\.prompt_cache_key\s*=/.test(quelle),
  "Ohne prompt_cache_key ist ein Cache-Treffer bei OpenAI Zufall",
);

// Both names for cache hits are read
const dir = mkdtempSync(join(process.cwd(), ".cache-check-"));
const out = join(dir, "usage.mjs");
let normalize;
try {
  await build({entryPoints:["../../lib/lukas-core/src/modell/usage.ts"], bundle:true, format:"esm", platform:"node", outfile:out});
  normalize = (await import("file://" + out)).normalizeUsage;
} finally { rmSync(dir, {recursive:true, force:true}); }
const treffer = (usage) => {
  const {receipt} = normalize({input_tokens:12000, output_tokens:0, ...usage});
  return {gelesen:receipt.cacheLesen ?? 0, geschrieben:receipt.cacheSchreiben ?? 0};
};
pruefe(quelle.includes("normalizeUsage(usage)"), "The model client must use the tested normalization");
pruefe(normalize({prompt_tokens:12000,completion_tokens:10,cache_read_input_tokens:4000}).total===12000,
  "Cache aliases must not increase the prompt total");

pruefe(
  treffer({ cache_read_input_tokens: 11600, cache_creation_input_tokens: 0 }).gelesen === 11600,
  "Anthropic-Treffer muessen gezaehlt werden",
);
pruefe(
  treffer({ input_tokens_details: { cached_tokens: 9000 } }).gelesen === 9000,
  "OpenAI-Treffer muessen gezaehlt werden",
);
pruefe(treffer({}).gelesen === 0, "Ohne Angabe muss 0 herauskommen, nicht NaN");
pruefe(
  Number.isFinite(treffer({ input_tokens_details: null }).gelesen),
  "Ein fehlendes Unterobjekt darf nicht zu NaN führen",
);

// 4th set of tools remains stable per entertainment ÷ •
/*
 * Tools are in front of the system prompt, and if the set changes between two messages, the cache no
 * longer meets the stable prompt, so the sentence can only grow behind; old names keep their
 * position.
 */
{
  const dir4 = mkdtempSync(join(process.cwd(), ".cache-werkzeuge-"));
  const out4 = join(dir4, "auswahl.mjs");
  await build({ entryPoints: ["src/lib/werkzeug-auswahl.ts"], bundle: true, format: "esm", platform: "node", outfile: out4, logLevel: "silent" });
  const { stabilerWerkzeugsatz } = await import(`file://${out4}`);
  rmSync(dir4, { recursive: true, force: true });
  const erst = stabilerWerkzeugsatz("chat-1", ["mcp_find_tool", "mcp_call", "web_search"]);
  const dann = stabilerWerkzeugsatz("chat-1", ["mcp_find_tool", "mcp_call", "email_search"]);
  pruefe(JSON.stringify(dann.slice(0, erst.length)) === JSON.stringify(erst), "Zweiter Zug muss den Werkzeugsatz des ersten als Praefix behalten");
  pruefe(dann.includes("email_search") && dann.at(-1) === "email_search", "Neue Werkzeuge kommen hinten dran");
  pruefe(JSON.stringify(stabilerWerkzeugsatz("chat-2", ["a"])) === '["a"]', "Andere Unterhaltung startet frisch");
  pruefe(JSON.stringify(stabilerWerkzeugsatz(undefined, ["b"])) === '["b"]', "Ohne Schluessel keine Erinnerung");
  pruefe(stabilerWerkzeugsatz("chat-3", ["x", "y"], 3).length === 2 && JSON.stringify(stabilerWerkzeugsatz("chat-3", ["z", "w"], 3)) === '["z","w"]',
    "Ueber der Obergrenze beginnt der Satz neu");
  pruefe(stabilerWerkzeugsatz("chat-1", []).length === 0, "Werkzeugfreie Nachricht bleibt werkzeugfrei");
}

// 5th telephone note: own key, growing transcript at the end
{
  const telefon = readFileSync("src/lib/telefon-anfragen.ts", "utf8");
  pruefe(/cacheKey: `lukas-telefon-notiz-\$\{sessionId\}`/.test(telefon), "Telefonnotiz braucht einen Schluessel pro Anruf");
  const memory = readFileSync("src/lib/ai/telefon-memory.ts", "utf8");
  pruefe(/JSON\.stringify\(\{ fragments: this\.parts, truncated/.test(memory), "Transkript-Snapshot muss mit den Fragmenten beginnen, damit Revisionen einen Praefix teilen");
  pruefe(/prompt_cache_key = input\.cacheKey \?\? `lukas-\$\{input\.quelle/.test(quelle), "Ohne eigenen Schluessel wird nach Kanal getrennt");
}

if (fehler > 0) {
  console.error(`\n${fehler} Fehler beim Caching.`);
  process.exit(1);
}
console.log("OK — Caching: brand fits correctly, keys set, hits of both providers are counted.");
