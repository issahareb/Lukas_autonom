// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// Exercise the same static HTML and classic scripts as the browser. No API,
// provider, database or credentials are needed here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import ts from "typescript";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const html = read("index.html");
const source = read("language.js");
const placeholders = text => (text.match(/\{\w+\}/g) ?? []).sort();
function setup(preference, languages = ["en-US"]) {
  const { window } = new JSDOM(html, { url: "https://example.test", runScripts: "outside-only" });
  Object.defineProperty(window.navigator, "languages", { value: languages });
  if (preference) window.localStorage.setItem("enterpriseLanguage", preference);
  const api = window.eval(source + "\n;({ uiText, uiError, uiLocale, roleLabel, enterpriseEnglish, labelSources, usageLimitText })");
  return { window, ...api };
}

const { window, uiText, uiError, roleLabel, enterpriseEnglish, labelSources } = setup("en", ["de-AT"]);
const doc = window.document;
assert.equal(doc.documentElement.lang, "en");
assert.equal(doc.getElementById("signin").textContent, "Sign in");
assert.equal(doc.getElementById("language").getAttribute("aria-label"), "Language");
assert.equal(roleLabel("employee"), "Employee");
assert.equal(uiError("Kontolimit erreicht. Deaktiviere zuerst ein anderes Konto."),
  "Account limit reached. Deactivate another account first.");
assert.equal(uiError("Texter ist nicht verbunden."), "Writer is not connected.");
assert.equal(uiError("Texter ist nicht verbunden. Unter Plugins einrichten."), "Writer is disconnected. Set it up under Plugins.");
assert.equal(uiError("Vorschlag passt nicht mehr: Liste nicht freigegeben"), "Proposal no longer valid: List not approved");
assert.equal(uiError("Custom message $1"), "Custom message $1");
assert.equal(uiError(null), "");
assert.equal(uiText("Version {version} bearbeiten", { version: "$1 {version}" }), "Edit version $1 {version}");
for (const value of ["constructor", "toString", "__proto__", "user content"]) {
  assert.equal(uiText(value), value);
}
for (const [key, value] of Object.entries(enterpriseEnglish)) {
  assert.ok(value.trim());
  assert.deepEqual(placeholders(value), placeholders(key), key);
}
// Dynamic content must never pass through the static shell translator.
const documentTitle = doc.createElement("p");
documentTitle.textContent = "Abmelden";
doc.body.append(documentTitle);
await Promise.resolve();
assert.equal(documentTitle.textContent, "Abmelden");

const invariant = new Set([
  "L.U.K.A.S.", "ENTERPRISE", "L.U.K.A.S. ENTERPRISE · PRIVATE EVALUATION", "Auto", "DE", "EN",
  "LUKAS Enterprise", "LUKAS", "Enterprise · Evaluation", "Team", "Plugins", "Skills", "Agent Builder",
  "Name", "Company Brain", "Admins", "Mission Control", "Administrator", "Issa Hareb",
]);
const check = key => {
  if (key && /\p{L}/u.test(key)) assert.ok(invariant.has(key) || Object.hasOwn(enterpriseEnglish, key), key);
};
const german = setup("invalid", ["de-CH"]);
const caps = {runsPerUserDay:12, totalRunsPerDay:90, maxModelRounds:8};
const english = setup("en");
const exhausted = english.usageLimitText(caps, {own:13,total:64});
assert.match(exhausted, /0 of 12/);
assert.match(exhausted, /26 of 90/);
assert.match(exhausted, /You have reached your daily limit/);
assert.doesNotMatch(exhausted, /undefined|concurrent/);
const team = german.usageLimitText({...caps,maxParallelRuns:5}, {own:1,total:90});
assert.match(team, /Bis zu 5 gleichzeitig/);
assert.match(team, /gemeinsame Tageslimit ist erreicht/);
english.window.close();
const shell = german.window.document;
assert.equal(german.uiLocale, "de-DE");
for (const area of ["#login", "#workspace"]) {
  const link = area + ' a[href="/licenses.txt"]';
  assert.equal(doc.querySelector(link).textContent, "Source code and licenses");
  assert.equal(shell.querySelector(link).textContent, "Quellcode und Lizenzen");
}
assert.equal(shell.getElementById("language").value, "auto");
assert.equal(shell.getElementById("signin").textContent, "Anmelden");
const walker = shell.createTreeWalker(shell.body, german.window.NodeFilter.SHOW_TEXT);
while (walker.nextNode()) {
  const node = walker.currentNode;
  if (!node.parentElement.closest("script,style,textarea,pre")) check(node.nodeValue.trim().replace(/\s+/g," "));
}
for (const attr of ["placeholder","aria-label","title","alt"])
  for (const node of shell.querySelectorAll("[" + attr + "]")) check(node.getAttribute(attr));
window.close();
german.window.close();

// Slack sends its own authentication errors to the callback client.
const slackErrors = new Set(["Invalid signature", "Unknown workspace", "Invalid callback"]);
for (const file of ["server.mjs", "operations.mjs", "actions.mjs", "flow-worker.mjs"]) {
  const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isPropertyAssignment(node) && node.name.getText() === "error" &&
        ts.isStringLiteralLike(node.initializer) && !slackErrors.has(node.initializer.text))
      check(node.initializer.text);
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
const seen = new Set();
for (const file of ["language.js", "operations.js", "workspace.js", "providers.js"]) {
  const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText() === "uiText" && ts.isStringLiteralLike(node.arguments[0]))
      check(labelSources.get(node.arguments[0].text) ?? node.arguments[0].text);
    if (file === "language.js" && ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)) {
      assert.ok(!seen.has(node.name.text), "Duplicate translation " + node.name.text);
      seen.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
assert.equal(seen.size, Object.keys(enterpriseEnglish).length);
console.log("PASS enterprise HTML, language preference, UI strings, placeholders and API errors", seen.size);
