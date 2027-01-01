// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run with node --import tsx. All data and responses are synthetic.
import test from "node:test";
import assert from "node:assert/strict";
import { selectTools } from "../src/lib/tool-selection.ts";
import { LUKAS_TOOLS } from "../src/lib/lukas-tool-catalog.ts";
import { ambiguousFirstTarget, completedBrowserPlan, hasApplicationQuestion } from "../src/lib/browser-receipt.ts";
import { FailedAttempts } from "../src/lib/tool-batch.ts";
import { merkeBild, nimmBilder } from "../src/lib/image-storage.ts";

const examples = [
  ["web_search","Suche im Web nach aktuellen Studien","Search the web for recent papers"],
  ["web_search","Wie ist das Wetter in Essen?","What is the weather in Essen?"],
  ["fetch_url","Lies https://example.org","Read https://example.org"],
  ["browse_page","Öffne die Seite im Browser","Open the page in the browser"],
  ["browser_do","Fülle das Partnerformular aus","Fill the partner form"],
  ["query_memory","Öffne das Formular und fülle es aus","Fill out the form"],
  ["browser_do","Klicke im Browser auf Weiter","Click Next in the browser"],
  ["email_search","Suche in meinem Posteingang nach Rechnungen","Search my inbox for invoices"],
  ["email_send","Sende eine E-Mail an Lea","Send an email to Lea"],
  ["telefon_status","Zeige meine verpassten Anrufe","Show my missed calls"],
  ["plane_rueckruf","Plane einen Rückruf für morgen","Schedule a callback for tomorrow"],
  ["storniere_rueckruf","Storniere den Rückruf","Cancel the callback"],
  ["send_sms","Sende eine SMS an Kim","Send an SMS to Kim"],
  ["lese_anfragen","Zeige neue Kundenanfragen","Show new customer inquiries"],
  ["firmenwissen_lesen","Lies unsere Preisliste","Read our price list"],
  ["save_memory","Merke dir meine Präferenz für kurze Antworten","Remember my preference for short replies"],
  ["query_memory","Was weißt du über mich?","What do you remember about me?"],
  ["plane_dauerauftrag","Erstelle jeden Montag einen Bericht","Create a report every Monday"],
  ["read_usage","Zeige das verbleibende Budget","Show the remaining budget"],
  ["read_diagnostics","Lies die Systemdiagnose","Read system diagnostics"],
  ["github_search_code","Durchsuche das Repository nach Fehlern","Search the repository for errors"],
  ["ask_subagent","Frage einen anderen Agenten um Rat","Ask another agent for advice"]
];
const offered = request => selectTools(LUKAS_TOOLS, request).map(t => t.function.name);
for (const [tool, de, en] of examples) {
  for (const request of [de, en]) test(request, () => assert.ok(offered(request).includes(tool), tool));
}
for (const [prompt, excluded] of [
  ["Search my inbox for yesterday's invoices", "web_search"],
  ["Show client enquiries", "web_search"],
  ["Read our company knowledge", "firmenwissen_speichern"],
  ["Do not send an email", "email_send"],
  ["Draft an SMS without sending it", "send_sms"],
  ["Don't schedule a callback", "plane_rueckruf"],
  ["Cancel the callback", "plane_rueckruf"],
  ["Do not cancel my callback", "storniere_rueckruf"],
  ["What do you remember about me?", "save_memory"],
  ["Don't click the button in the browser", "browser_do"],
  ["Nur einen Entwurf, bitte die Mail nicht senden", "email_send"],
]) test(prompt, () => assert.ok(!offered(prompt).includes(excluded), excluded));

test("closed-input drafts never offer tools, including generic dispatch", () => {
  for (const prompt of [
    "Schreibe eine Mail. Nutze ausschließlich die vorliegenden Informationen. Nur einen Entwurf. Keine externen Aktionen.",
    "Berechne die Kosten nur anhand der Daten. Direkt im Chat, ohne Werkzeuge.",
    "Use only the supplied facts. Draft only, no external actions.",
  ]) assert.deepEqual(offered(prompt), []);
  assert.ok(offered("Search the web for recent papers. Draft only.").includes("web_search"));
  assert.ok(!offered("Use only the supplied facts. Draft only, no external actions.").includes("web_search"));
  assert.ok(offered("Send an email using only the supplied facts.").includes("email_send"));
});

for (const [request, expected, excluded] of [
  ["Merke im Kundenportal einen Termin vor und frage zuerst nach.", ["browser_do", "frage_betreiber"], ["save_memory"]],
  ["Markiere im Portal die eingegangene Bestellung.", ["browser_do"], ["save_memory"]],
  ["Flag the ticket in our support portal", ["browser_do"], ["save_memory"]],
  ["Im Portal nur lesen, keine Änderungen. Zeige mir die Buchung.", ["browse_page"], ["browser_do"]],
  ["Merke dir meine neue Adresse", ["save_memory"], ["browser_do"]],
  ["Was kosten Betreuung und Hosting?", [], ["execute_on_host","reset_sandbox","execute_command"]],
  ["Nutze die Befehle in der lokalen Dokumentation zum Anlegen des Eintrags.", ["execute_command"], ["execute_on_host"]],
  ["Run the command in the terminal", ["execute_command"], ["execute_on_host"]],
  ["Bitte keine Befehle ausführen. Erkläre das Build-Skript.", [], ["execute_command","execute_on_host"]],
  ["Welche Termine gelten aktuell für meine Projekte?", ["query_memory"], ["web_search"]],
  ["Korrektur im Projektgedächtnis. Die Frist ist Donnerstag.", ["query_memory","save_memory"], ["web_search"]],
]) test(request, () => {
  const names = offered(request);
  for (const name of expected) assert.ok(names.includes(name),name);
  for (const name of excluded) assert.ok(!names.includes(name),name);
});

test("partial and contradictory receipts cannot complete a plan", () => {
  const plan = [{ art: "oeffne" }, { art: "klicke" }];
  const [a, b] = plan.map(({art}, i) => ({ art, nummer: i+1, ok: true, info: "ok" }));
  const complete = schritte => completedBrowserPlan(plan, { ok: true, schritte });
  assert.equal(complete([a, b]), true);
  for (const trace of [[], [a], [b, a], [a, a], [a, b, b], [a, null], [a, {...b, ok: false}],
                       [a, {...b, nummer: 1}], [a, {...b, art: "tippe"}], undefined]) {
    assert.equal(complete(trace), false);
  }
  assert.equal(completedBrowserPlan(plan, {ok: true, schritte: [a,b], fehler: "error"}), false);
});

test("identical captures refresh once, images remain scoped and expire on read", t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1 });
  const put = (id, name, data) => merkeBild(id, name, data, "image/jpeg", "browser");
  put(1,"a","A"); put(1,"b","B"); put(1,"b","B");
  put(2,"a","A"); put(2,"b","A");
  assert.deepEqual(nimmBilder(1).map(i => i.quelle), ["a","b"]);
  assert.deepEqual(nimmBilder(1), []);
  assert.equal(nimmBilder(2).length, 2);
  put(3,"a","A"); put(3,"a","B");
  assert.equal(nimmBilder(3).length, 2);
  put(4,"a","A");
  t.mock.timers.tick(300000);
  assert.deepEqual(nimmBilder(4), []);
});

test("unchanged read cycles advise once and never block new evidence", () => {
  const state = new FailedAttempts();
  const read = query => ({ name: "web_search", arguments: JSON.stringify({query}) });
  const step = (q, body = "observation") => state.record([read(q)], [false], [body]);
  for (const q of ["a", "b", "a"]) assert.deepEqual(step(q), []);
  assert.equal(step("b").length, 1);
  assert.equal(state.blocked(read("a")), false);
  assert.deepEqual(step("a"), []);
  assert.deepEqual(step("a", "different"), []);
  assert.deepEqual(step("a"), []);
  state.record([{name: "email_send", arguments: "{}"}], [false], ["ok"]);
  assert.deepEqual(step("a"), []);
  assert.deepEqual(step("b"), []);
});


test("only the service's explicit first-step ambiguity proves no dispatch", () => {
  const plan = [{ art: "klicke", wahl: "Details" }];
  const first = { nummer: 1, art: "klicke", ok: false, info: "Mehrere Treffer", reason: "ambiguous_target" };
  const failed = { ok: false, schritte: [first] };
  assert.equal(ambiguousFirstTarget(plan, failed), true);
  for (const change of [{ ok: true }, { einzeln: true }, { uebernommen: true }, { fehler: "timeout" },
    { schritte: [] }, { schritte: [first, first] }, { schritte: [{ ...first, reason: undefined }] },
    { schritte: [{ ...first, art: "tippe" }] }, { schritte: [{ ...first, nummer: 2 }] },
    { schritte: [{ ...first, ok: true }] }])
    assert.equal(ambiguousFirstTarget(plan, { ...failed, ...change }), false);
  assert.equal(ambiguousFirstTarget([], failed), false);
  assert.equal(ambiguousFirstTarget([{ art: "oeffne" }], failed), false);
});

test("an application writing field is distinct from a link or ordinary note", () => {
  assert.equal(hasApplicationQuestion(["textarea:textarea #project_description"]), true);
  assert.equal(hasApplicationQuestion(["textarea Motivation"]), true);
  for (const fields of [undefined, [], [null], ["a motivation", "input:text #name", "textarea:textarea #notes"]])
    assert.equal(hasApplicationQuestion(fields), false);
});
