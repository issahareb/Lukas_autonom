// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Static app boundaries only. Device behavior belongs in the iOS test target.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = path => readFileSync(new URL("../../apps/ios/Lukas/" + path, import.meta.url), "utf8");
const direct = suffix => source("PersonalPlan/DirectPlan" + suffix + ".swift");
const agent = direct(""), auth = direct("Auth"), entry = direct("Entry");
const responses = direct("Responses"), store = direct("Store"), view = direct("View");
const tools = direct("Tools"), background = direct("Background");

test("iPhone entry is available before server choice and without checking a paid Lukas entitlement", () => {
  const welcome = source("Connect/WelcomeView.swift");
  assert.match(welcome, /DirectPlanEntry\(\)\s+if AppState\.hosted != nil \{ SignInChoices/);
  assert.match(source("Home/SettingsView.swift"), /Section \{ DirectPlanEntry\(\) \}/);
  assert.match(source("Chat/Composer.swift"), /DirectPlanEntry\(compact: true/);
  assert.doesNotMatch(entry + view + agent, /\bisFree\b|\.offer\b|\.guest\b|\.showsPlans\b|\.purchase\b|PersonalPlanAPI/);
  assert.match(entry, /service == nil.+standalone\.v1/);
  assert.match(entry, /cloud\.address\.url\.absoluteString.+account\.id\.uuidString/);
});

test("only fixed OpenAI auth and inference hosts receive direct requests", () => {
  const urls = Array.from((auth + responses).replace(/^\/\/ SPDX-.*$/gm, "").matchAll(/https?:\/\/([^"/?]+)/g), match => match[1]);
  assert.deepEqual([...new Set(urls)].sort(), ["127.0.0.1:\\(port)", "api.openai.com", "auth.openai.com"]);
  assert.match(auth, /kSecAttrAccessibleWhenUnlockedThisDeviceOnly/);
  assert.match(auth, /kSecAttrSynchronizable as String: false/);
  assert.match(auth, /"code_challenge_method": "S256"/);
  assert.match(direct("Identity"), /SecKeyVerifySignature/);
  for (const transport of [auth, responses]) {
    assert.match(transport, /willPerformHTTPRedirection[\s\S]+completionHandler\(nil\)/);
  }
  assert.doesNotMatch(agent + tools + store, /URLSession|HTTPLukas|\.cloud\b|\.service\b|PersonalPlanAPI|OPENAI_API_KEY/);
  assert.match(responses, /"store": false, "stream": true/);
  assert.doesNotMatch(responses, /previous_response_id|image_generation|code_interpreter/);
});

test("only completed function calls are accepted and child requests have no tool privileges", () => {
  assert.match(responses, /type == "response\.completed"[\s\S]+try completed\(result/);
  assert.match(responses, /names\.contains\(call.name\), ids\.insert\(call.id\).inserted/);
  assert.match(responses, /strictObject\(Data\(arguments.utf8\)\) != nil/);
  assert.deepEqual(Array.from(tools.matchAll(/function\("(\w+)"/g), m => m[1]),
    ["local_time", "calculate", "search_memory", "ask_subagent"]);
  assert.match(agent, /request\.memory \? memories : nil/);
  assert.match(agent, /request\.agents && usage\.subagents < 3/);
  assert.match(agent, /if usage.subagents >= 3/);
  assert.match(agent, /respond\(request, input: analyst, tools: \[\]\)/);
  assert.equal(agent.match(/DirectPlanResponses\.run\(/g)?.length, 1);
  assert.match(agent, /usage\.unmeasured \+= 1[\s\S]+DirectPlanResponses\.run[\s\S]+usage\.unmeasured -= 1/);
});

test("local journal is bound to the verified account, excludes attachments and is erased on logout", () => {
  assert.match(store, /archive\.binding == identity\.binding/);
  assert.match(store, /\.atomic, \.completeFileProtection/);
  assert.match(store, /isExcludedFromBackup = true/);
  const fields = store.slice(store.indexOf("struct DirectPlanMessage"), store.indexOf("struct DirectPlanStore"));
  assert.doesNotMatch(fields, /:\s*Data\b|access_token|refresh_token|base64|image_url|jpeg/);
  assert.match(agent, /question\.user, !answer\.user, question\.turn == answer\.turn/);
  assert.match(agent, /journal\.unfinished = true[\s\S]+try await execute\(request/);
  assert.match(source("App/AppState.swift"), /func forget\(\) \{\s+directPlan\.forget\(directProfile\)/);
  assert.match(entry, /DirectPlanAuth\.forget[\s\S]+DirectPlanStore\(scope: scope\)\.erase/);
});

test("background work is opt-in per request and never queues a model replay", () => {
  assert.match(view, /var allowBackground = false/);
  assert.match(view, /plan\.send\([\s\S]+resetPermissions\(\)/);
  assert.match(agent, /if allowBackground \{[\s\S]+DirectPlanBackground\(turn: turn\)/);
  assert.match(agent, /request\.background && background\?\.granted == true/);
  assert.match(agent, /currentTurn == request\.turn, current, !Task\.isCancelled/);
  assert.match(background, /request\.strategy = \.fail/);
  assert.match(background, /job\.expirationHandler = [\s\S]+self\.stop\(\)/);
  assert.match(background, /endBackgroundTask\(brief\)/);
  assert.doesNotMatch(background, /DirectPlanResponses|\.send\(|\.execute\(|\.queue\b/);
  assert.match(source("Info.plist"), /directplan\.\*<\/string>/);
});
