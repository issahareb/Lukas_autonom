// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run with Node 24. No application services, credentials or model calls required.
import assert from "node:assert/strict";
import * as apiGerman from "../src/locales/de.ts";
import * as apiEnglish from "../src/locales/en.ts";
import * as coreGerman from "../../../lib/lukas-core/src/locales/de.ts";
import * as coreEnglish from "../../../lib/lukas-core/src/locales/en.ts";

const tokens = text => (text.match(/\{\{[^{}\n]+\}\}|\b[a-zA-Z]+(?:_[a-zA-Z0-9]+)+\b|<slot:\d+>/g) ?? []).sort();
let count = 0;
for (const [de, en] of [[apiGerman, apiEnglish], [coreGerman, coreEnglish]]) {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(de).sort());
  for (const [scope, messages] of Object.entries(de)) {
    assert.deepEqual(Object.keys(en[scope]).sort(), Object.keys(messages).sort(), scope);
    for (const [key, german] of Object.entries(messages)) {
      const english = en[scope][key];
      const id = scope + "." + key;
      assert.equal(typeof english, typeof german, id);
      if (typeof german === "function") assert.equal(english.length, german.length, id);
      const render = value => typeof value === "function"
        ? value(...Array.from({ length: value.length }, (_, i) => "<slot:" + i + ">"))
        : value;
      assert.ok(render(english).trim(), id);
      assert.deepEqual(tokens(render(english)), tokens(render(german)), id);
      count++;
    }
  }
}
for (const catalog of [apiGerman, apiEnglish]) {
  const full = catalog.libLukasSoulMessages.assistantInstructions("Author", "Example");
  for (const [key, anchor] of Object.entries(catalog.libLukasPromptSelectionMessages)) {
    if (typeof anchor === "string" && anchor.startsWith("##")) {
      assert.equal(full.split("\n").filter(line => line.startsWith(anchor)).length, 1, key);
    }
  }
}
console.log("Verified " + count + " message pairs, tool names and substitutions.");
