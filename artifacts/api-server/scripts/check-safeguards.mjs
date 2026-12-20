// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the basic protection of the private API. Three things that are all slightly wrong: 1 CORS.
 * Before that, it said app.use(cors()) — any other site was allowed to make requests in a registered
 * person's browser AND read the response. The opposite direction is just as important: the widget on
 * Anna’s portfolio MUST continue to come from the outside, otherwise you switch off the public chat
 * with the protection. It is meant to slow down a spinning loop — but never Lukas himself (who calls
 * from localhost) and never a webhook (Meta and OpenAI don’t repeat forever, a discarded message is
 * gone). Exactly one of them is dangerous: if you turn off the microphone via permission policy, the
 * voice channel remains muted — and without error messages.
 */
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".schutz-check-"));
const out = join(dir, "safeguards.mjs");

await build({
  entryPoints: ["src/middlewares/safeguards.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const {
  herkunftErlaubt,
  korsRegeln,
  sicherheitsKopfzeilen,
  apiDrossel,
  klientIp,
  drosselZuruecksetzen,
  gleicherToken,
} = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const anfrage = (pfad, { origin, ip, proto, host = "lukas.beispiel.de" } = {}) => ({
  path: pfad,
  ip: ip ?? "203.0.113.7",
  secure: false,
  headers: {
    host,
    ...(origin ? { origin } : {}),
    ...(ip ? { "x-forwarded-for": ip } : {}),
    ...(proto ? { "x-forwarded-proto": proto } : {}),
  },
});

const antwort = () => {
  const kopf = {};
  return {
    kopf,
    status: null,
    koerper: null,
    setHeader(name, wert) {
      kopf[name] = wert;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(daten) {
      this.koerper = daten;
      return this;
    },
  };
};

const durch = (mw, req) => {
  const res = antwort();
  let weiter = false;
  mw(req, res, () => {
    weiter = true;
  });
  return { weiter, res };
};

// Strategie Modell Edelstein Fähigkeiten Strategie — — — — —
process.env.LUKAS_ALLOWED_ORIGINS = "https://beispiel.de, www.beispiel.de";

pruefe(
  "Your own host may",
  herkunftErlaubt(anfrage("/api/lukas/memories"), "https://lukas.beispiel.de"),
);
pruefe(
  "a registered origin may be:",
  herkunftErlaubt(anfrage("/api/lukas/memories"), "https://beispiel.de"),
);
pruefe(
  "Also entered without a diagram",
  herkunftErlaubt(anfrage("/api/lukas/memories"), "https://www.beispiel.de"),
);
pruefe(
  "A foreign side must not",
  !herkunftErlaubt(anfrage("/api/lukas/memories"), "https://boese.example"),
);
pruefe(
  "An origin that looks like one's own must not be",
  !herkunftErlaubt(anfrage("/api/lukas/memories"), "https://lukas.beispiel.de.boese.example"),
);
pruefe(
  "Nonsense in the Origin Head must not",
  !herkunftErlaubt(anfrage("/api/lukas/memories"), "nicht-mal-eine-url"),
);
pruefe(
  "without origin (server call, curl, same page)",
  herkunftErlaubt(anfrage("/api/lukas/memories"), undefined),
);

// Contrary: the public part must remain open.
pruefe(
  "The widget comes from a foreign side",
  herkunftErlaubt(anfrage("/api/public/chat"), "https://irgendein-portfolio.example"),
);
pruefe(
  "The WhatsApp webhook also",
  herkunftErlaubt(anfrage("/api/whatsapp/webhook"), "https://graph.facebook.com"),
);
pruefe(
  "and static files outside the API anyway",
  herkunftErlaubt(anfrage("/widget.js"), "https://irgendwo.example"),
);

// Without a list, only your own host remains.
delete process.env.LUKAS_ALLOWED_ORIGINS;
pruefe(
  "without LUKAS_ALLOWED_ORIGINS, your own host still applies",
  herkunftErlaubt(anfrage("/api/lukas/memories"), "https://lukas.beispiel.de"),
);
pruefe(
  "and no one else",
  !herkunftErlaubt(anfrage("/api/lukas/memories"), "https://beispiel.de"),
);

// The rulebook for the cors package passes the decision.
let regel = null;
korsRegeln(anfrage("/api/lukas/memories", { origin: "https://boese.example" }), (_e, o) => {
  regel = o;
});
pruefe("The Kors Rules reject foreign origin", regel?.origin === false);
korsRegeln(anfrage("/api/public/chat", { origin: "https://boese.example" }), (_e, o) => {
  regel = o;
});
pruefe("and allows the public part", regel?.origin === true);

// Headers Strategie Modell Fähigkeiten Edelstein konzept ++ ÷ philosophie Protein —
{
  const { weiter, res } = durch(sicherheitsKopfzeilen, anfrage("/chat"));
  pruefe("The headers don't stop anything", weiter);
  pruefe("No guesses on the content type", res.kopf["X-Content-Type-Options"] === "nosniff");
  pruefe("No foreign framework", res.kopf["X-Frame-Options"] === "SAMEORIGIN");
  pruefe("Referrers restricted", Boolean(res.kopf["Referrer-Policy"]));
  pruefe(
    "das MIKROFON bleibt erlaubt — sonst ist der Sprachkanal stumm",
    /microphone=\(self\)/.test(res.kopf["Permissions-Policy"] ?? ""),
  );
  pruefe(
    "Kamera und Ort sind zu",
    /camera=\(\)/.test(res.kopf["Permissions-Policy"] ?? "") &&
      /geolocation=\(\)/.test(res.kopf["Permissions-Policy"] ?? ""),
  );
  pruefe("Without HTTPS, no HSTS", !res.kopf["Strict-Transport-Security"]);
}
{
  const { res } = durch(sicherheitsKopfzeilen, anfrage("/chat", { proto: "https" }));
  pruefe("But behind HTTPS,", Boolean(res.kopf["Strict-Transport-Security"]));
}

// Strategie Edelstein ÷ konzept struktur — – • • the only realistic way to read it is through a
// script introduced — which is opposed to script-src.
{
  const { res } = durch(sicherheitsKopfzeilen, anfrage("/chat"));
  const csp = res.kopf["Content-Security-Policy"] ?? "";
  pruefe("There is a CSP", csp.length > 0);
  pruefe("Foreign scripts are locked out", /script-src 'self'(;|$)/.test(csp));
  pruefe("and no 'unsafe-inline' in the script", !/script-src[^;]*unsafe-inline/.test(csp));
  pruefe("Nothing can embed us except ourselves.", /frame-ancestors 'self'/.test(csp));
  pruefe("Plugins are made of", /object-src 'none'/.test(csp));

  // Counter direction: what the dashboard really needs has to come through.
  pruefe("The voice channel reaches OpenAI directly", /connect-src[^;]*api\.openai\.com/.test(csp));
  pruefe("Listening gets an explicit own WebSocket original for Safari", csp.includes("wss://" + anfrage("/chat").headers.host));
  pruefe("and by WebSocket", /connect-src[^;]*wss:\/\/\*\.openai\.com/.test(csp));
  pruefe("foreign images (appendices, media) are displayed", /img-src[^;]*https:/.test(csp));
  pruefe("Term styles are allowed", /style-src[^;]*'unsafe-inline'/.test(csp));
  pruefe("Workers from Blobs too", /worker-src[^;]*blob:/.test(csp));
}
{
  // The widget is embedded in foreign pages – their CSP applies there.
  const { res } = durch(sicherheitsKopfzeilen, anfrage("/widget.js"));
  pruefe("The widget does not have a CSP", !res.kopf["Content-Security-Policy"]);
}
{
  process.env.LUKAS_CSP = "report";
  const { res } = durch(sicherheitsKopfzeilen, anfrage("/chat"));
  pruefe("Report mode is only reported", Boolean(res.kopf["Content-Security-Policy-Report-Only"]));
  pruefe("and nothing is blocked", !res.kopf["Content-Security-Policy"]);
  process.env.LUKAS_CSP = "off";
  const aus = durch(sicherheitsKopfzeilen, anfrage("/chat")).res;
  pruefe("and completely switched off if something breaks", !aus.kopf["Content-Security-Policy"]);
  delete process.env.LUKAS_CSP;
}

// Strategie Edelstein Strategie ÷ ÷ Edelstein – – — — `a !== b` breaks off at the first false sign,
// and from this one can guess a token piece by piece.
pruefe("The right token fits", gleicherToken("geheim-123", "geheim-123"));
pruefe("a false not", !gleicherToken("geheim-124", "geheim-123"));
pruefe("A shorter not", !gleicherToken("geheim", "geheim-123"));
pruefe("a longer not", !gleicherToken("geheim-123-mehr", "geheim-123"));
pruefe("No token is not access", !gleicherToken(undefined, "geheim-123"));
pruefe("And an empty one, especially not", !gleicherToken("", ""));

/*
 * And now the real promise — that the six lines do NOT check on it. "" And what you noticed in a
 * mutation sample is, if you replace the whole hull with `return a === b', all the cases remain
 * green on top. No wonder — they check the result, and it’s the same for both versions. The property
 * in question here is not the result, but the DURATION: `a !== b` breaks off at the first false
 * sign, and over many attempts a token sign by sign can be reconstructed from it. This property
 * cannot be measured meaningfully – a time measurement in the millisecond range would be pure noise
 * on a divided CI runner and would sometimes turn green, sometimes red. What remains is the design
 * itself: the function must use timingSafeEqual and must not directly compare the two values
 * anywhere. A structural test is weaker than a behavioral test — but infinitely better than the
 * false impression that something is secured here that it is not.
 */
{
  const quelle = readFileSync(
    new URL("../src/middlewares/safeguards.ts", import.meta.url),
    "utf8",
  );
  const rumpf = quelle.slice(
    quelle.indexOf("export function gleicherToken"),
    quelle.indexOf("export function klientIp"),
  );
  pruefe("same token compares time constant", /timingSafeEqual\(einA, einB\)/.test(rumpf));
  pruefe(
    "und nirgends direkt mit === oder !==",
    !/\b(a|einA)\s*[!=]==\s*(b|einB)\b/.test(rumpf),
  );
}

// 3. Limit Edelstein Edelstein Edelstein — —
process.env.LUKAS_RATE_LIMIT = "5";
drosselZuruecksetzen();

let durchgelassen = 0;
let geblockt = 0;
for (let i = 0; i < 8; i++) {
  const { weiter, res } = durch(apiDrossel, anfrage("/api/lukas/memories", { ip: "198.51.100.4" }));
  if (weiter) durchgelassen++;
  else {
    geblockt++;
    pruefe("The block says 429", res.statusCode === 429);
    pruefe("and when it will be again", Number(res.kopf["Retry-After"]) > 0);
  }
}
pruefe(`genau 5 kommen durch (waren ${durchgelassen})`, durchgelassen === 5);
pruefe(`der Rest wird geblockt (waren ${geblockt})`, geblockt === 3);

pruefe(
  "Another address is unaffected.",
  durch(apiDrossel, anfrage("/api/lukas/memories", { ip: "198.51.100.99" })).weiter,
);
pruefe(
  "Lukas himself (localhost) is never braked",
  Array.from({ length: 50 }, () =>
    durch(apiDrossel, anfrage("/api/lukas/memories", { ip: "127.0.0.1" })).weiter,
  ).every(Boolean),
);
pruefe(
  "a webhook is never slowed down – a discarded message is gone",
  Array.from({ length: 50 }, () =>
    durch(apiDrossel, anfrage("/api/whatsapp/webhook", { ip: "198.51.100.4" })).weiter,
  ).every(Boolean),
);
pruefe(
  "The public chat has its own, narrower limit and is not double braked here",
  durch(apiDrossel, anfrage("/api/public/chat", { ip: "198.51.100.4" })).weiter,
);
pruefe(
  "the health check always comes through – otherwise Railway kills the deployment",
  Array.from({ length: 50 }, () =>
    durch(apiDrossel, anfrage("/healthz", { ip: "198.51.100.4" })).weiter,
  ).every(Boolean),
);

// The address behind the proxy counts, not the proxy's.
pruefe(
  "behind the proxy counts the real address",
  klientIp({ ip: "10.0.0.1", headers: { "x-forwarded-for": "198.51.100.4, 10.0.0.1" } }) ===
    "198.51.100.4",
);

// A limit of 0 or nonsense turns off the brake instead of locking everything.
process.env.LUKAS_RATE_LIMIT = "keine-zahl";
drosselZuruecksetzen();
pruefe(
  "A nonsensical limit does not lock everything out",
  durch(apiDrossel, anfrage("/api/lukas/memories", { ip: "198.51.100.4" })).weiter,
);
delete process.env.LUKAS_RATE_LIMIT;

if (fehler > 0) process.exit(1);
console.log("OK — Protection: Stranger origin outside, widget and webhooks inside, limit only brakes strangers.");
