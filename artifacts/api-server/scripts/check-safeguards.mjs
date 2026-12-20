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
  herkunftErlaubt: originAllowed,
  korsRegeln: korsRules,
  sicherheitsKopfzeilen: securityHeaders,
  apiDrossel: apiThrottle,
  klientIp: clientIp,
  drosselZuruecksetzen: throttleReset,
  gleicherToken: sameToken,
} = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const enquiry = (pathValue, { origin, ip, proto, host = "lukas.beispiel.de" } = {}) => ({
  path: pathValue,
  ip: ip ?? "203.0.113.7",
  secure: false,
  headers: {
    host,
    ...(origin ? { origin } : {}),
    ...(ip ? { "x-forwarded-for": ip } : {}),
    ...(proto ? { "x-forwarded-proto": proto } : {}),
  },
});

const answer = () => {
  const header = {};
  return {
    kopf: header,
    status: null,
    koerper: null,
    setHeader(name, value) {
      header[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.koerper = data;
      return this;
    },
  };
};

const through = (mw, req) => {
  const res = answer();
  let next = false;
  mw(req, res, () => {
    next = true;
  });
  return { weiter: next, res };
};

// Strategie Modell Edelstein Fähigkeiten Strategie — — — — —
process.env.LUKAS_ALLOWED_ORIGINS = "https://beispiel.de, www.beispiel.de";

check(
  "Your own host may",
  originAllowed(enquiry("/api/lukas/memories"), "https://lukas.beispiel.de"),
);
check(
  "a registered origin may be:",
  originAllowed(enquiry("/api/lukas/memories"), "https://beispiel.de"),
);
check(
  "Also entered without a diagram",
  originAllowed(enquiry("/api/lukas/memories"), "https://www.beispiel.de"),
);
check(
  "A foreign side must not",
  !originAllowed(enquiry("/api/lukas/memories"), "https://boese.example"),
);
check(
  "An origin that looks like one's own must not be",
  !originAllowed(enquiry("/api/lukas/memories"), "https://lukas.beispiel.de.boese.example"),
);
check(
  "Nonsense in the Origin Head must not",
  !originAllowed(enquiry("/api/lukas/memories"), "nicht-mal-eine-url"),
);
check(
  "without origin (server call, curl, same page)",
  originAllowed(enquiry("/api/lukas/memories"), undefined),
);

// Contrary: the public part must remain open.
check(
  "The widget comes from a foreign side",
  originAllowed(enquiry("/api/public/chat"), "https://irgendein-portfolio.example"),
);
check(
  "The WhatsApp webhook also",
  originAllowed(enquiry("/api/whatsapp/webhook"), "https://graph.facebook.com"),
);
check(
  "and static files outside the API anyway",
  originAllowed(enquiry("/widget.js"), "https://irgendwo.example"),
);

// Without a list, only your own host remains.
delete process.env.LUKAS_ALLOWED_ORIGINS;
check(
  "without LUKAS_ALLOWED_ORIGINS, your own host still applies",
  originAllowed(enquiry("/api/lukas/memories"), "https://lukas.beispiel.de"),
);
check(
  "and no one else",
  !originAllowed(enquiry("/api/lukas/memories"), "https://beispiel.de"),
);

// The rulebook for the cors package passes the decision.
let rule = null;
korsRules(enquiry("/api/lukas/memories", { origin: "https://boese.example" }), (_e, o) => {
  rule = o;
});
check("The Kors Rules reject foreign origin", rule?.origin === false);
korsRules(enquiry("/api/public/chat", { origin: "https://boese.example" }), (_e, o) => {
  rule = o;
});
check("and allows the public part", rule?.origin === true);

// Headers Strategie Modell Fähigkeiten Edelstein konzept ++ ÷ philosophie Protein —
{
  const { weiter: next, res } = through(securityHeaders, enquiry("/chat"));
  check("The headers don't stop anything", next);
  check("No guesses on the content type", res.kopf["X-Content-Type-Options"] === "nosniff");
  check("No foreign framework", res.kopf["X-Frame-Options"] === "SAMEORIGIN");
  check("Referrers restricted", Boolean(res.kopf["Referrer-Policy"]));
  check(
    "das MIKROFON bleibt erlaubt — sonst ist der Sprachkanal stumm",
    /microphone=\(self\)/.test(res.kopf["Permissions-Policy"] ?? ""),
  );
  check(
    "Kamera und Ort sind zu",
    /camera=\(\)/.test(res.kopf["Permissions-Policy"] ?? "") &&
      /geolocation=\(\)/.test(res.kopf["Permissions-Policy"] ?? ""),
  );
  check("Without HTTPS, no HSTS", !res.kopf["Strict-Transport-Security"]);
}
{
  const { res } = through(securityHeaders, enquiry("/chat", { proto: "https" }));
  check("But behind HTTPS,", Boolean(res.kopf["Strict-Transport-Security"]));
}

// Strategie Edelstein ÷ konzept struktur — – • • the only realistic way to read it is through a
// script introduced — which is opposed to script-src.
{
  const { res } = through(securityHeaders, enquiry("/chat"));
  const csp = res.kopf["Content-Security-Policy"] ?? "";
  check("There is a CSP", csp.length > 0);
  check("Foreign scripts are locked out", /script-src 'self'(;|$)/.test(csp));
  check("and no 'unsafe-inline' in the script", !/script-src[^;]*unsafe-inline/.test(csp));
  check("Nothing can embed us except ourselves.", /frame-ancestors 'self'/.test(csp));
  check("Plugins are made of", /object-src 'none'/.test(csp));

  // Counter direction: what the dashboard really needs has to come through.
  check("The voice channel reaches OpenAI directly", /connect-src[^;]*api\.openai\.com/.test(csp));
  check("Listening gets an explicit own WebSocket original for Safari", csp.includes("wss://" + enquiry("/chat").headers.host));
  check("and by WebSocket", /connect-src[^;]*wss:\/\/\*\.openai\.com/.test(csp));
  check("foreign images (appendices, media) are displayed", /img-src[^;]*https:/.test(csp));
  check("Term styles are allowed", /style-src[^;]*'unsafe-inline'/.test(csp));
  check("Workers from Blobs too", /worker-src[^;]*blob:/.test(csp));
}
{
  // The widget is embedded in foreign pages – their CSP applies there.
  const { res } = through(securityHeaders, enquiry("/widget.js"));
  check("The widget does not have a CSP", !res.kopf["Content-Security-Policy"]);
}
{
  process.env.LUKAS_CSP = "report";
  const { res } = through(securityHeaders, enquiry("/chat"));
  check("Report mode is only reported", Boolean(res.kopf["Content-Security-Policy-Report-Only"]));
  check("and nothing is blocked", !res.kopf["Content-Security-Policy"]);
  process.env.LUKAS_CSP = "off";
  const off = through(securityHeaders, enquiry("/chat")).res;
  check("and completely switched off if something breaks", !off.kopf["Content-Security-Policy"]);
  delete process.env.LUKAS_CSP;
}

// Strategie Edelstein Strategie ÷ ÷ Edelstein – – — — `a !== b` breaks off at the first false sign,
// and from this one can guess a token piece by piece.
check("The right token fits", sameToken("geheim-123", "geheim-123"));
check("a false not", !sameToken("geheim-124", "geheim-123"));
check("A shorter not", !sameToken("geheim", "geheim-123"));
check("a longer not", !sameToken("geheim-123-mehr", "geheim-123"));
check("No token is not access", !sameToken(undefined, "geheim-123"));
check("And an empty one, especially not", !sameToken("", ""));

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
  const source = readFileSync(
    new URL("../src/middlewares/safeguards.ts", import.meta.url),
    "utf8",
  );
  const body = source.slice(
    source.indexOf("function sameToken"),
    source.indexOf("function clientIp"),
  );
  check("same token compares time constant", /timingSafeEqual\(oneA, oneB\)/.test(body));
  check(
    "und nirgends direkt mit === oder !==",
    !/\b(a|oneA)\s*[!=]==\s*(b|oneB)\b/.test(body),
  );
}

// 3. Limit Edelstein Edelstein Edelstein — —
process.env.LUKAS_RATE_LIMIT = "5";
throttleReset();

let permitted = 0;
let blocked = 0;
for (let i = 0; i < 8; i++) {
  const { weiter: next, res } = through(apiThrottle, enquiry("/api/lukas/memories", { ip: "198.51.100.4" }));
  if (next) permitted++;
  else {
    blocked++;
    check("The block says 429", res.statusCode === 429);
    check("and when it will be again", Number(res.kopf["Retry-After"]) > 0);
  }
}
check(`genau 5 kommen durch (waren ${permitted})`, permitted === 5);
check(`der Rest wird geblockt (waren ${blocked})`, blocked === 3);

check(
  "Another address is unaffected.",
  through(apiThrottle, enquiry("/api/lukas/memories", { ip: "198.51.100.99" })).weiter,
);
check(
  "Lukas himself (localhost) is never braked",
  Array.from({ length: 50 }, () =>
    through(apiThrottle, enquiry("/api/lukas/memories", { ip: "127.0.0.1" })).weiter,
  ).every(Boolean),
);
check(
  "a webhook is never slowed down – a discarded message is gone",
  Array.from({ length: 50 }, () =>
    through(apiThrottle, enquiry("/api/whatsapp/webhook", { ip: "198.51.100.4" })).weiter,
  ).every(Boolean),
);
check(
  "The public chat has its own, narrower limit and is not double braked here",
  through(apiThrottle, enquiry("/api/public/chat", { ip: "198.51.100.4" })).weiter,
);
check(
  "the health check always comes through – otherwise Railway kills the deployment",
  Array.from({ length: 50 }, () =>
    through(apiThrottle, enquiry("/healthz", { ip: "198.51.100.4" })).weiter,
  ).every(Boolean),
);

// The address behind the proxy counts, not the proxy's.
check(
  "behind the proxy counts the real address",
  clientIp({ ip: "10.0.0.1", headers: { "x-forwarded-for": "198.51.100.4, 10.0.0.1" } }) ===
    "198.51.100.4",
);

// A limit of 0 or nonsense turns off the brake instead of locking everything.
process.env.LUKAS_RATE_LIMIT = "keine-zahl";
throttleReset();
check(
  "A nonsensical limit does not lock everything out",
  through(apiThrottle, enquiry("/api/lukas/memories", { ip: "198.51.100.4" })).weiter,
);
delete process.env.LUKAS_RATE_LIMIT;

if (errorValue > 0) process.exit(1);
console.log("OK — Protection: Stranger origin outside, widget and webhooks inside, limit only brakes strangers.");
