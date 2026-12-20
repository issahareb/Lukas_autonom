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

const source = readFileSync("../../lib/lukas-core/src/model/model-client.ts", "utf8");

let errorValue = 0;
const check = (condition, text) => {
  if (!condition) {
    console.error("FEHLER — " + text);
    errorValue++;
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
    entryPoints: ["src/lib/ai/cache-marker.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out2,
    logLevel: "silent",
  });
  const { CACHE_TRENNER: CACHE_SEPARATOR, systemBloecke: systemBlocks, ohneTrenner: withoutSeparator } = await import(`file://${out2}`);
  rmSync(dir2, { recursive: true, force: true });

  const soul = "DU BIST LUKAS. ".repeat(200);
  const monday = `${soul}${CACHE_SEPARATOR}Gefühl: neugierig. Erinnerungen: A, B.`;
  const tuesday = `${soul}${CACHE_SEPARATOR}Gefühl: müde. Erinnerungen: A, B, C, D.`;

  const a = systemBlocks(monday);
  const b = systemBlocks(tuesday);

  check(a.length === 2, "Mit Trennmarke müssen es ZWEI Blöcke sein, sonst gibt es nichts zu treffen");
  check(
    a.every((bl) => bl.cache_control?.type === "ephemeral"),
    "Jeder Block braucht cache_control — ohne passiert bei Anthropic nichts",
  );

  /*
   * THAT's the real promise: the stable part remains the same even when feelings and memories
   * change.
   */
  check(
    a[0].text === b[0].text,
    "Zwei Prompts, die sich nur hinter der Marke unterscheiden, MÜSSEN denselben ersten Block ergeben",
  );
  check(a[1].text !== b[1].text, "Der wechselnde Teil muss sich dagegen unterscheiden dürfen");

  // The brand itself must not arrive anywhere at the model.
  check(
    a.every((bl) => !bl.text.includes(CACHE_SEPARATOR)),
    "Die Trennmarke darf in keinem Block stehen — sonst liest das Modell eine sinnlose Zeile",
  );
  check(
    !withoutSeparator(monday).includes(CACHE_SEPARATOR),
    "ohneTrenner muss die Marke restlos entfernen — für alle Anbieter außer Anthropic",
  );

  // Without a brand: exactly one block, old behavior.
  const short = systemBlocks("Ein kurzer Prompt ohne Marke.");
  check(short.length === 1, "Ohne Trennmarke bleibt es bei EINEM Block");
  check(short[0].cache_control?.type === "ephemeral", "Auch der eine Block trägt die Marke");

  // If the prompt ends on the brand, no empty block will result – Anthropic rejects it.
  check(
    systemBlocks(`${soul}${CACHE_SEPARATOR}`).length === 1,
    "Ein Prompt, der auf der Marke endet, darf keinen leeren Block erzeugen",
  );
  check(
    systemBlocks(`${soul}${CACHE_SEPARATOR}   `).length === 1,
    "Auch nicht, wenn dahinter nur Leerraum steht",
  );
}

// And the mark must be set in the system prompt at all.
check(
  readFileSync("src/lib/system-prompt.ts", "utf8").includes("${CACHE_SEPARATOR}"),
  "Ohne Marke im System-Prompt nützt die beste Aufteilung nichts",
);
check(
  !/system:\s*converted\.system\s*,/.test(source),
  "Der System-Prompt darf nicht als nackter String gehen, sonst gibt es keine Stelle für die Marke",
);

// OpenAI: Keys for similar requests to meet
check(
  /request\.prompt_cache_key\s*=/.test(source),
  "Ohne prompt_cache_key ist ein Cache-Treffer bei OpenAI Zufall",
);

// Both names for cache hits are read
const dir = mkdtempSync(join(process.cwd(), ".cache-check-"));
const out = join(dir, "usage.mjs");
let normalize;
try {
  await build({entryPoints:["../../lib/lukas-core/src/model/usage.ts"], bundle:true, format:"esm", platform:"node", outfile:out});
  normalize = (await import("file://" + out)).normalizeUsage;
} finally { rmSync(dir, {recursive:true, force:true}); }
const hits = (usage) => {
  const {receipt} = normalize({input_tokens:12000, output_tokens:0, ...usage});
  return {gelesen:receipt.cacheLesen ?? 0, geschrieben:receipt.cacheSchreiben ?? 0};
};
check(source.includes("normalizeUsage(usage)"), "The model client must use the tested normalization");
check(normalize({prompt_tokens:12000,completion_tokens:10,cache_read_input_tokens:4000}).total===12000,
  "Cache aliases must not increase the prompt total");

check(
  hits({ cache_read_input_tokens: 11600, cache_creation_input_tokens: 0 }).gelesen === 11600,
  "Anthropic-Treffer muessen gezaehlt werden",
);
check(
  hits({ input_tokens_details: { cached_tokens: 9000 } }).gelesen === 9000,
  "OpenAI-Treffer muessen gezaehlt werden",
);
check(hits({}).gelesen === 0, "Ohne Angabe muss 0 herauskommen, nicht NaN");
check(
  Number.isFinite(hits({ input_tokens_details: null }).gelesen),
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
  await build({ entryPoints: ["src/lib/tool-selection.ts"], bundle: true, format: "esm", platform: "node", outfile: out4, logLevel: "silent" });
  const { stabilerWerkzeugsatz: stableToolSet } = await import(`file://${out4}`);
  rmSync(dir4, { recursive: true, force: true });
  const erst = stableToolSet("chat-1", ["mcp_find_tool", "mcp_call", "web_search"]);
  const then = stableToolSet("chat-1", ["mcp_find_tool", "mcp_call", "email_search"]);
  check(JSON.stringify(then.slice(0, erst.length)) === JSON.stringify(erst), "Zweiter Zug muss den Werkzeugsatz des ersten als Praefix behalten");
  check(then.includes("email_search") && then.at(-1) === "email_search", "Neue Werkzeuge kommen hinten dran");
  check(JSON.stringify(stableToolSet("chat-2", ["a"])) === '["a"]', "Andere Unterhaltung startet frisch");
  check(JSON.stringify(stableToolSet(undefined, ["b"])) === '["b"]', "Ohne Schluessel keine Erinnerung");
  check(stableToolSet("chat-3", ["x", "y"], 3).length === 2 && JSON.stringify(stableToolSet("chat-3", ["z", "w"], 3)) === '["z","w"]',
    "Ueber der Obergrenze beginnt der Satz neu");
  check(stableToolSet("chat-1", []).length === 0, "Werkzeugfreie Nachricht bleibt werkzeugfrei");
}

// 5th telephone note: own key, growing transcript at the end
{
  const phone = readFileSync("src/lib/phone-enquiries.ts", "utf8");
  check(/cacheKey: `lukas-telefon-notiz-\$\{sessionId\}`/.test(phone), "Telefonnotiz braucht einen Schluessel pro Anruf");
  const memory = readFileSync("src/lib/ai/phone-memory.ts", "utf8");
  check(/JSON\.stringify\(\{ fragments: this\.parts, truncated/.test(memory), "Transkript-Snapshot muss mit den Fragmenten beginnen, damit Revisionen einen Praefix teilen");
  check(/prompt_cache_key = input\.cacheKey \?\? `lukas-\$\{input\.quelle/.test(source), "Ohne eigenen Schluessel wird nach Kanal getrennt");
}

if (errorValue > 0) {
  console.error(`\n${errorValue} Fehler beim Caching.`);
  process.exit(1);
}
console.log("OK — Caching: brand fits correctly, keys set, hits of both providers are counted.");
