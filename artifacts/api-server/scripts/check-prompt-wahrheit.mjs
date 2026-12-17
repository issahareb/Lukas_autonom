// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Prompt-Wahrheit: Was der Prompt Lukas ueber Freigaben, Versand und
 * Vorstellung sagt, muss zu dem passen, was der Code tut — und darf sich
 * nicht selbst widersprechen. Jeder Punkt hier war einmal falsch:
 *   - "Mails verschicken ohne Rueckfrage" neben "email_send braucht Freigabe"
 *     neben "nur wenn der Betreiber senden sagt" (drei Regeln fuer eine Sache);
 *   - "execute_on_host: R3, jeder Befehl braucht Freigabe", waehrend der Code R1 sagt;
 *   - ein mitten in einen anderen geratener Satz (telefon_hinweis);
 *   - Anrufe ohne KI-Hinweis in der Begruessung.
 */
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';

let fehler = 0;
const pruefe = (was, ok) => { if (!ok) { console.error('FEHLER: ' + was); fehler++; } };

const seele = await readFile('src/lib/lukas-soul.ts', 'utf8');
const quellen = await Promise.all([
  'src/lib/lukas-soul.ts', 'src/lib/system-prompt.ts', 'src/lib/public-prompt.ts', 'src/lib/vertrieb.ts', 'src/lib/telefon-geschaeft.ts',
  'src/lib/ai/live-session.ts', 'src/lib/ai/telefon-sprachprofil.ts', 'src/lib/lukas-tools.ts', 'src/lib/lukas-tools-katalog.ts',
].map(async p => [p, await readFile(p, 'utf8')]));

// ── E-Mail: genau eine Regel ────────────────────────────────────────────
pruefe('kein "Mails verschicken" ohne Rueckfrage', !/Mails?\s+schreiben\s+und\s+verschicken/.test(seele));
pruefe('kein "NUR wenn der Betreiber senden sagt"', !/NUR wenn (?:\{\{BETREIBER\}\}|Anna) in derselben Nachricht/.test(seele));
pruefe('email_send als Freigabe beschrieben', /email_send: Fertigen Entwurf[\s\S]{0,120}Freigabe/.test(seele));

// ── Host: Prompt sagt, was der Code tut ─────────────────────────────────
pruefe('kein pauschales "Deshalb R3" fuer den Host', !/Deshalb R3/.test(seele));
pruefe('Host-Ausnahme nach fremden Inhalten beschrieben', /fremde\s+Inhalte gelesen[\s\S]{0,200}Freigabe/.test(seele));
const dir = await mkdtemp(join(process.cwd(), '.check-prompt-wahrheit-'));
try {
  const out = join(dir, 'policy.mjs');
  await build({ entryPoints: ['src/lib/policy.ts'], outfile: out, bundle: true, platform: 'node', format: 'esm', logLevel: 'error',
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /^@workspace\/db$|\/logger$|\/mcp$|\/code-sandbox$|\/email$/ }, a => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const db = { execute: async () => ({rows:[]}) }; export const approvalsTable = {}; export const approvals = {}; export const isLinkFromEmail = () => false; export const logger = { info(){}, warn(){}, error(){} }; export const mcpServerRisiko = () => undefined; export const isIsolatedBackend = () => false; export default {};' }));
    } }], external: ['drizzle-orm'] });
  const policy = await import(pathToFileURL(out).href);
  const ohne = policy.riskFor('execute_on_host', {});
  pruefe(`Host ohne fremde Inhalte = R1 wie im Prompt (ist ${ohne})`, ohne === 'R1');
  if (typeof policy.markiereFremdinhalt === 'function') {
    pruefe('ohne Fremdinhalt bleibt der Host frei', policy.riskFor('execute_on_host', {}, 4711) === 'R1');
    await policy.markiereFremdinhalt(4711, 'memory_search');
    pruefe('eigenes Gedaechtnis gilt nicht als fremd', policy.riskFor('execute_on_host', {}, 4711) === 'R1');
    await policy.markiereFremdinhalt(4711, 'web_search');
    pruefe('Host nach fremden Inhalten braucht Freigabe', policy.needsApproval(policy.riskFor('execute_on_host', {}, 4711)));
    pruefe('Anruf nach fremden Inhalten braucht Freigabe', policy.needsApproval(policy.riskFor('ruf_an', {}, 4711)));
    pruefe('andere Unterhaltung bleibt unberuehrt', policy.riskFor('execute_on_host', {}, 4712) === 'R1');
    await policy.markiereFremdinhalt(4713, 'mcp__github__get_issue');
    pruefe('fremde MCP-Werkzeuge zaehlen als Fremdinhalt', policy.riskFor('propose_code_change', {}, 4713) !== 'R1' || policy.riskFor('propose_code_change', {}) !== 'R1');
    pruefe('Lesewerkzeuge selbst steigen nicht', policy.riskFor('web_search', {}, 4711) === policy.riskFor('web_search', {}));
  } else {
    pruefe('markiereFremdinhalt existiert (Prompt verspricht die Ausnahme)', false);
  }
} catch (err) {
  // Falls die Policy sich nicht isoliert buendeln laesst, haelt die Textpruefung.
  console.error('Hinweis: Policy nicht isoliert pruefbar —', err.message.split('\n')[0]);
  fehler++;
} finally { await rm(dir, { recursive: true, force: true }); }

// ── Satzbau: kein Satz mitten im Satz ───────────────────────────────────
pruefe('kein zerschnittener telefon_hinweis-Satz', !/Aufnahme erst, wenn telefon_hinweis/.test(seele));
pruefe('keine Zeile, die mit einem kleingeschriebenen Werkzeugnamen ohne Aufzaehlung beginnt',
  !/^telefon_status den Aufnahmestatus/m.test(seele));

// ── KI-Hinweis in jeder Vorstellung ─────────────────────────────────────
for (const [pfad, text] of quellen) {
  pruefe(`${pfad}: kein "ohne den Zusatz KI"`, !/ohne den Zusatz\s*[„'"]KI/.test(text));
  pruefe(`${pfad}: kein "KI-Natur nicht ungefragt"`, !/KI-Natur nicht ungefragt/.test(text));
  pruefe(`${pfad}: keine Vorstellung als blosser "Assistent"`, !/hier ist Lukas, ein Assistent[“'"]/.test(text));
}

// ── Stimmung darf die Arbeit nicht verschlechtern ──────────────────────
pruefe('kein "sei kuerzer, kuehler" bei Kraenkung', !/sei kürzer, kühler/.test(seele));
pruefe('Stimmung beruehrt Sorgfalt nicht', /NIE davon betroffen: Sorgfalt/.test(seele));

if (fehler) { console.error(`${fehler} Widerspruch/Widersprueche zwischen Prompt und Code.`); process.exit(1); }
console.log('OK — Prompt-Wahrheit: eine E-Mail-Regel, Host-Stufe wie im Code, KI-Hinweis in jeder Vorstellung, Stimmung ohne Qualitaetsverlust.');
