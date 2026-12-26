// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readLocalizedSource } from "./localized-source.mjs";
/*
 * Prompt truth: What the Prompt Lukas says about permits, shipping and presentation must fit in with
 * what the code does – and must not contradict itself. Every point here was once wrong: - "Send mail
 * without a back question" next to "email_send needs approval" next to 'only if the operator says
 * send' (three rules for one thing); - "execute_on_host: R3, every command needs approval", while
 * the code says R1; - one sentence caught in the middle of another (phone_hint); - calls without AI
 * hint in the greeting.
 */
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';

let errorValue = 0;
const check = (was, ok) => { if (!ok) { console.error('FEHLER: ' + was); errorValue++; } };

const soul = readLocalizedSource('src/lib/lukas-soul.ts');
const sources = await Promise.all([
  'src/lib/lukas-soul.ts', 'src/lib/system-prompt.ts', 'src/lib/public-prompt.ts', 'src/lib/sales.ts', 'src/lib/business-phone.ts',
  'src/lib/ai/live-session.ts', 'src/lib/ai/phone-voice-profile.ts', 'src/lib/lukas-tools.ts', 'src/lib/lukas-tool-catalog.ts',
].map(async p => [p, readLocalizedSource(p)]));

// Email: exactly one rule — —
check("No \"send mail\" without a question", !/Mails?\s+schreiben\s+und\s+verschicken/.test(soul));
check("no \"ONLY when the operator says send\"", !/NUR wenn (?:\{\{BETREIBER\}\}|Anna) in derselben Nachricht/.test(soul));
check("email_send described as permission", /email_send: Fertigen Entwurf[\s\S]{0,120}Freigabe/.test(soul));

// Host: Prompt says what the code does — — —
check("No blanket \"That's why R3\" for the host", !/Deshalb R3/.test(soul));
check("Host exception described by third party content", /fremde\s+Inhalte gelesen[\s\S]{0,200}Freigabe/.test(soul));
const dir = await mkdtemp(join(process.cwd(), '.check-prompt-wahrheit-'));
try {
  const out = join(dir, 'policy.mjs');
  await build({ entryPoints: ['src/lib/policy.ts'], outfile: out, bundle: true, platform: 'node', format: 'esm', logLevel: 'error',
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /^@workspace\/db$|\/logger$|\/mcp$|\/code-sandbox$|\/email$/ }, a => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const db = { execute: async () => ({rows:[]}) }; export const approvalsTable = {}; export const approvals = {}; export const isLinkFromEmail = () => false; export const logger = { info(){}, warn(){}, error(){} }; export const mcpServerRisiko = () => undefined; export const isIsolatedBackend = () => false; export default {};' }));
    } }], external: ['drizzle-orm'] });
  const policy = await import(pathToFileURL(out).href);
  const without = policy.riskFor('execute_on_host', {});
  check("Unconfigured host approval defaults to R3", without === "R3");
  process.env.LUKAS_HOST_APPROVAL="false"; // Exercise explicit legacy opt-out and source escalation.
  if (typeof policy.markiereFremdinhalt === 'function') {
    check("without third-party content, the host remains free", policy.riskFor('execute_on_host', {}, 4711) === 'R1');
    await policy.markiereFremdinhalt(4711, 'memory_search');
    check("Your own right is not considered a foreigner.", policy.riskFor('execute_on_host', {}, 4711) === 'R1');
    await policy.markiereFremdinhalt(4711, 'web_search');
    check("Host for third-party content needs approval", policy.needsApproval(policy.riskFor('execute_on_host', {}, 4711)));
    check("Call for third-party content needs approval", policy.needsApproval(policy.riskFor('ruf_an', {}, 4711)));
    check("Other entertainment remains untroubled", policy.riskFor('execute_on_host', {}, 4712) === 'R1');
    await policy.markiereFremdinhalt(4713, 'mcp__github__get_issue');
    check("Count foreign MCP tools as foreign content", policy.riskFor('propose_code_change', {}, 4713) !== 'R1' || policy.riskFor('propose_code_change', {}) !== 'R1');
    check("Reading tools themselves do not rise", policy.riskFor('web_search', {}, 4711) === policy.riskFor('web_search', {}));
  } else {
    check("External content exists (prompt promises the exception)", false);
  }
} catch (err) {
  // If the policy cannot be isolated, the text checker holds.
  console.error("Note: Policy not auditable in isolation —", err.message.split('\n')[0]);
  errorValue++;
} finally { await rm(dir, { recursive: true, force: true }); }

// sentence structure: no sentence in the middle of the sentence —
check("No cut-up telephone_reference sentence", !/Aufnahme erst, wenn telefon_hinweis/.test(soul));
check("No line starting with a lowercase toolname without a count",
  !/^telefon_status den Aufnahmestatus/m.test(soul));

// AI clue in every imagination
for (const [pathValue, text] of sources) {
  check(`${pathValue}: kein "ohne den Zusatz KI"`, !/ohne den Zusatz\s*[„'"]KI/.test(text));
  check(`${pathValue}: kein "KI-Natur nicht ungefragt"`, !/KI-Natur nicht ungefragt/.test(text));
  check(`${pathValue}: keine Vorstellung als blosser "Assistent"`, !/hier ist Lukas, ein Assistent[“'"]/.test(text));
}

// Mood must not deteriorate work — —
check("No \"be kuerzer, kuehler\" at Kraenkung", !/sei kürzer, kühler/.test(soul));
check("Mood does not affect care", /NIE davon betroffen: Sorgfalt/.test(soul));

if (errorValue) { console.error(`${errorValue} Widerspruch/Widersprueche zwischen Prompt und Code.`); process.exit(1); }
console.log("OK — prompt truth: an email rule, host level as in code, AI clue in every imagination, mood without loss of quality.");
