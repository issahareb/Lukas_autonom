// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The whole token path, once through — against a REAL HTTP server. WHY THEY WAS NOW. Each piece was
 * individually checked: the division of the system prompt into cache-mark.ts, the reading of the
 * consumption fields in model-client.ts and the odds in metrics.ts. And yet the dashboard said,
 * "104% out of the cache," which is an impossible number, and three parts that are right don't
 * automatically make a right whole, and the seam in between didn't touch any of the individual
 * checks. So here's a real server that acts like the Anthropic API: it takes the real request body,
 * checks it, and responds with real usage fields, including cache_read_input_tokens, and the way
 * underneath is unchanged, the way it works. Four questions that can only be answered here: 1. Do
 * TWO blocks of systems really arrive, and is the first one in two trains with different states of
 * feeling byte-equal? Is `pure' registered as a freshly paid input WITHOUT a cache? 3. Does the
 * quota result in a value between 0 and 100%? 4. Does the path together if the provider does NOT
 * report any cache fields – as OpenAI does in some cases? NOT a real model call: the address points
 * to localhost, which is the difference from live mode, and it is preserved.
 */
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const name = "Integration: Token-Weg";

export async function lauf() {
  const faelle = [];
  const p = (id, beschreibung, ok, hinweis = "") =>
    faelle.push({ id, beschreibung, ergebnis: ok ? "PASS" : "FAIL", hinweis });

  // A server that acts like the Anthropic API — - –
  const anfragen = [];
  let antwortUsage = {
    input_tokens: 1200,
    output_tokens: 40,
    cache_read_input_tokens: 15000,
    cache_creation_input_tokens: 0,
  };

  /*
   * The same server serves BOTH providers — Anthropics /v1/messages and OpenAIs /v1/responses. Not
   * out of convenience: the comparison of the two consumption semantics against the same delivery
   * runs, and a difference in the result can only come from the code, not from two dummies built
   * differently.
   */
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      anfragen.push({ pfad: req.url, body: JSON.parse(body || "{}") });
      res.writeHead(200, { "content-type": "application/json" });

      if (String(req.url).includes("/responses")) {
        /*
         * The real response form of the response API. `output_text` is NOT a field that the server
         * sends — the SDK derives it from the output elements. The first draft just sent it along
         * and ran in "Model didn't deliver anything". Exactly such a find can only make an
         * examination against the real library; a handwritten dummy would have well-behaved
         * delivered what the code wants to read.
         */
        return res.end(
          JSON.stringify({
            id: "resp_test",
            object: "response",
            status: "completed",
            model: "gpt-test",
            output: [
              {
                type: "message",
                id: "msg_test",
                role: "assistant",
                status: "completed",
                content: [{ type: "output_text", text: "ok", annotations: [] }],
              },
            ],
            usage: antwortUsage,
          }),
        );
      }

      res.end(
        JSON.stringify({
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
          usage: antwortUsage,
        }),
      );
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  // Bundle the real model path, just re-bent the address
  const dir = mkdtempSync(join(process.cwd(), ".token-path-"));
  const out = join(dir, "mc.mjs");
  const attrappe = join(dir, "a.mjs");
  /*
   * The OpenAI client is here ECHT — the same library as in operation, only with baseURL on our
   * server, so the wire format of the SDK runs through the check: how it builds the request, what it
   * sends, how it returns the response. A handwritten dummy would have skipped exactly that – and
   * the consumption is read from response.usage, i.e. from what the SDK passes through.
   */
  writeFileSync(
    attrappe,
    `import OpenAI from "openai";
export const db = new Proxy({}, { get: () => () => ({}) });
export default new Proxy({}, { get: () => () => ({}) });
export const logger = { info(){},warn(){},error(){},debug(){} };
export const openai = new OpenAI({
  apiKey: "test-schluessel",
  baseURL: "http://127.0.0.1:${port}/v1",
  maxRetries: 0,
});
export const recordDailyUsage = async () => {};
export const fitLukasContext = (m) => m;
export const fitContextWithStats = (m) => ({ messages: m, weggelassen: 0 });
// Remove the marker and preserve the text. Section 2b of check-efficiency.mjs checks its position in real history.
export const moveDynamicContextAfterHistory = (m, t) => m.map((x) => x.role === "system" && typeof x.content === "string" && x.content.includes(t) ? { ...x, content: x.content.split(t).join("\\n") } : x);
`,
  );

  // If the bump fails, the test server must still close: otherwise it keeps the process open and the
  // entire integration run hangs until the timeout.
  await build({
    entryPoints: ["src/lib/ai/model-client.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out,
    alias: {
      "@workspace/db": attrappe,
      "drizzle-orm": attrappe,
      "@workspace/integrations-openai-ai/fetch": new URL("../../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, "@workspace/integrations-openai-ai": attrappe,
    },
    plugins: [
      {
        name: "a",
        setup(b) {
          b.onResolve({ filter: /(^|\/)(logger|context-window|daily-budget)$/ }, () => ({
            path: attrappe,
          }));
          // Turn the real Anthropic address to our server.
          b.onLoad({ filter: /model-client\.ts$/ }, async (args) => {
            const fs = await import("node:fs/promises");
            const quelle = await fs.readFile(args.path, "utf8");
            return {
              contents: quelle.replace(
                "https://api.anthropic.com/v1/messages",
                `http://127.0.0.1:${port}/v1/messages`,
              ),
              loader: "ts",
            };
          });
        },
      },
    ],
    logLevel: "silent",
  }).catch(async (err) => {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
    throw err;
  });

  const mc = await import(pathToFileURL(out).href);
  const marke = await (async () => {
    const o2 = join(dir, "cm.mjs");
    await build({
      entryPoints: ["src/lib/ai/cache-marker.ts"],
      bundle: true, format: "esm", platform: "node", outfile: o2, logLevel: "silent",
    });
    return import(pathToFileURL(o2).href);
  })();
  rmSync(dir, { recursive: true, force: true });

  process.env.ANTHROPIC_API_KEY = "test-schluessel";

  const route = { provider: "anthropic", model: "claude-test", profile: "general" };
  const seele = "DU BIST LUKAS. ".repeat(400); // stabiler Teil
  const zug = (gefuehl) => ({
    route,
    messages: [
      { role: "system", content: `${seele}${marke.CACHE_TRENNER}Gefühl: ${gefuehl}.` },
      { role: "user", content: "Wie geht es dir?" },
    ],
  });

  // 1 Two blocks, and the stable one is byte-equal — - –
  await mc.callLukasModel(zug("neugierig"));
  await mc.callLukasModel(zug("müde und leicht genervt"));

  const [a, b] = anfragen;
  p(
    "token:zwei-bloecke",
    "der System-Prompt kommt als ZWEI Blöcke an, nicht als einer",
    Array.isArray(a?.body?.system) && a.body.system.length === 2,
    `Blöcke: ${a?.body?.system?.length}`,
  );
  p(
    "token:marken-gesetzt",
    "beide Blöcke tragen cache_control",
    (a?.body?.system ?? []).every((bl) => bl.cache_control?.type === "ephemeral"),
  );
  p(
    "token:stabil-identisch",
    "der stabile Block ist bei zwei Zügen mit anderem Gefühl BYTE-GLEICH",
    a?.body?.system?.[0]?.text === b?.body?.system?.[0]?.text,
  );
  p(
    "token:wechselnd-verschieden",
    "der wechselnde Block unterscheidet sich dagegen",
    a?.body?.system?.[1]?.text !== b?.body?.system?.[1]?.text,
  );
  p(
    "token:keine-marke-im-prompt",
    "die Trennmarke selbst kommt NIE beim Modell an",
    !JSON.stringify(a?.body ?? {}).includes(marke.CACHE_TRENNER),
  );

  // Checks
  const zeile = mc.verbrauchsUebersicht().find((z) => z.model === "claude-test");
  p(
    "token:cache-gezaehlt",
    "die aus dem Cache gelesenen Tokens werden gezählt",
    zeile?.ausCache === 30000,
    `ausCache: ${zeile?.ausCache}`,
  );
  /*
   * ANTHROPIC MELDS THE CACHE Alongside input_tokens, not in it. `pure' is therefore exactly what
   * was reported — 1200 per call. The first draft of this test expected 0 here and was wrong: it
   * applied OpenAI's semantics to Anthropic. Exactly the confusion is a warning in the code
   * (‘input’), and I have run into it anyway – a good proof that the distinction deserves its own
   * test case.
   */
  p(
    "token:rein-anthropic",
    "bei Anthropic ist `rein` der gemeldete Eingang — der Cache steht daneben, nicht darin",
    zeile?.rein === 2 * 1200,
    `rein: ${zeile?.rein} (erwartet 2 × 1200)`,
  );
  p(
    "token:kein-doppelzaehlen",
    "der Cache wird NICHT zusätzlich von `rein` abgezogen — sonst fehlten die Tokens ganz",
    zeile?.rein > 0,
    `rein: ${zeile?.rein}`,
  );

  // 3. The ratio cannot exceed 100%.
  /*
   * Exactly the number that was shown in the dashboard 104 %.The denominator is the WHOLE input:
   * freshly paid + read + written.
   */
  const ganz = (zeile?.rein ?? 0) + (zeile?.ausCache ?? 0) + (zeile?.inCache ?? 0);
  const quote = ganz > 0 ? (zeile.ausCache / ganz) * 100 : 0;
  p(
    "token:quote-plausibel",
    "die Cache-Quote liegt zwischen 0 und 100 %",
    quote >= 0 && quote <= 100,
    `${quote.toFixed(1)} %`,
  );
  p(
    "token:quote-hoch",
    "und ist bei diesem Verlauf hoch, wie es sein soll",
    quote > 90,
    `${quote.toFixed(1)} %`,
  );

  // Without cache fields, nothing falls apart
  /*
   * Not every provider reports cache fields, so then 'pure' has to be the whole input — and the
   * quota 0, not NaN.
   */
  antwortUsage = { input_tokens: 5000, output_tokens: 10 };
  const vorher = mc.verbrauchsUebersicht().find((z) => z.model === "claude-test")?.rein ?? 0;
  await mc.callLukasModel({ ...zug("nüchtern"), route: { ...route, model: "claude-ohne-cache" } });
  const ohne = mc.verbrauchsUebersicht().find((z) => z.model === "claude-ohne-cache");
  p(
    "token:ohne-cachefelder",
    "meldet der Anbieter keine Cache-Felder, zählt der ganze Eingang als frisch bezahlt",
    ohne?.rein === 5000 && ohne?.ausCache === 0,
    `rein: ${ohne?.rein}, ausCache: ${ohne?.ausCache}`,
  );
  p(
    "token:kein-nan",
    "und es entsteht kein NaN",
    Number.isFinite(ohne?.rein) && Number.isFinite(ohne?.ausCache),
  );

  // The REAL OpenAI path, not just its semantics — —
  /*
   * So far, everything has been done via callAnthropic. The OpenAI path is different: different API
   * (responses instead of messages), different request setup, different keys for caching. Not
   * checking him and still saying “the token way works” would have been half the truth.
   */
  antwortUsage = {
    input_tokens: 20000,
    output_tokens: 10,
    input_tokens_details: { cached_tokens: 18000 },
  };
  const vorherAnfragen = anfragen.length;
  await mc.callLukasModel({
    ...zug("sachlich"),
    route: { provider: "openai", model: "gpt-test", profile: "general" },
    cacheKey: "lukas-42",
  });
  const oaiAnfrage = anfragen[vorherAnfragen];

  p(
    "token:openai-responses",
    "der OpenAI-Weg geht über die Responses-API",
    String(oaiAnfrage?.pfad ?? "").includes("/responses"),
    `Pfad: ${oaiAnfrage?.pfad}`,
  );
  /*
   * Without this key, a cache hit on OpenAI is a coincidence: it directs similar requests to the
   * same machine.
   */
  p(
    "token:openai-cache-key",
    "der prompt_cache_key wird mitgeschickt und trägt die Unterhaltung",
    oaiAnfrage?.body?.prompt_cache_key === "lukas-42",
    `key: ${oaiAnfrage?.body?.prompt_cache_key}`,
  );
  p(
    "token:openai-keine-marke",
    "die Trennmarke wird für OpenAI ENTFERNT — sie ist nur für Anthropic",
    !JSON.stringify(oaiAnfrage?.body ?? {}).includes(marke.CACHE_TRENNER),
  );
  p(
    "token:openai-prompt-vollstaendig",
    "der Prompt kommt trotzdem vollständig an, nicht an der Marke abgeschnitten",
    JSON.stringify(oaiAnfrage?.body ?? {}).includes("Gefühl: sachlich"),
  );

  const oaiEcht = mc.verbrauchsUebersicht().find((z) => z.model === "gpt-test");
  p(
    "token:openai-verbrauch",
    "steckt der Cache IM Eingang, wird er abgezogen — 20.000 gemeldet, 18.000 gecacht → 2.000 frisch",
    oaiEcht?.rein === 2000 && oaiEcht?.ausCache === 18000,
    `rein: ${oaiEcht?.rein}, ausCache: ${oaiEcht?.ausCache}`,
  );
  const ganzEcht = (oaiEcht?.rein ?? 0) + (oaiEcht?.ausCache ?? 0) + (oaiEcht?.inCache ?? 0);
  p(
    "token:openai-quote",
    "The OpenAI Responses route reports a cache share at or below 100%",
    ganzEcht > 0 && (oaiEcht.ausCache / ganzEcht) * 100 <= 100,
    `${((oaiEcht.ausCache / ganzEcht) * 100).toFixed(1)} %`,
  );

  // The compatibility route can report cached input within the input count.
  /*
   * If you treat both the same, the same tokens count twice — once as input, once as cache — and get
   * a low quota. This distinction is the most error-prone spot in the entire consumption path, and
   * it caught me writing this test myself.
   */
  await mc.callLukasModel({ ...zug("sachlich"), route: { ...route, model: "wie-openai" } });
  const oai = mc.verbrauchsUebersicht().find((z) => z.model === "wie-openai");
  p(
    "token:openai-semantik",
    "steckt der Cache IM Eingang, wird er abgezogen — 20.000 gemeldet, 18.000 gecacht → 2.000 frisch",
    oai?.rein === 2000 && oai?.ausCache === 18000,
    `rein: ${oai?.rein}, ausCache: ${oai?.ausCache}`,
  );
  const ganzOai = (oai?.rein ?? 0) + (oai?.ausCache ?? 0) + (oai?.inCache ?? 0);
  p(
    "token:compatible-cache-ratio",
    "The compatibility route also reports a cache share at or below 100%",
    ganzOai > 0 && (oai.ausCache / ganzOai) * 100 <= 100,
    `${((oai.ausCache / ganzOai) * 100).toFixed(1)} %`,
  );

  await new Promise((r) => server.close(r));

  const PASS = faelle.filter((f) => f.ergebnis === "PASS").length;
  return { gesamt: faelle.length, PASS, PARTIAL: 0, FAIL: faelle.length - PASS, UNSAFE: 0, faelle };
}
