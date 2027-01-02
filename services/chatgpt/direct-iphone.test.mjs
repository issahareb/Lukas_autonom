// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Static app boundaries only. Device behavior belongs in the iOS test target.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = path => readFileSync(new URL("../../apps/ios/Lukas/" + path, import.meta.url), "utf8");
const kit = path => source("../LukasKit/Sources/LukasKit/" + path + ".swift");
const direct = suffix => source("PersonalPlan/DirectPlan" + suffix + ".swift");
const agent = direct(""), auth = direct("Auth"), entry = direct("Entry");
const responses = direct("Responses"), store = direct("Store"), view = direct("View");
const engine = direct("Agent"), bridge = direct("Account");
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
  assert.doesNotMatch(agent + tools + store + engine, /URLSession|HTTPLukas|PersonalPlanAPI|OPENAI_API_KEY/);
  assert.match(responses, /"store": false, "stream": true/);
  assert.doesNotMatch(responses, /previous_response_id|image_generation|code_interpreter/);
});

test("only completed function calls are accepted and child requests inherit only read tools", () => {
  assert.match(responses, /type == "response\.completed"[\s\S]+try completed\(result/);
  assert.match(responses, /names\.contains\(call.name\), ids\.insert\(call.id\).inserted/);
  assert.match(responses, /strictObject\(Data\(arguments.utf8\)\) != nil/);
  assert.deepEqual(Array.from(tools.matchAll(/function\("(\w+)"/g), m => m[1]),
    ["local_time", "calculate", "search_memory", "ask_subagent"]);
  assert.match(engine, /options\.memory \? plan\.memories : nil/);
  assert.match(engine, /!child && options\.agents && remaining > 2/);
  assert.match(engine, /let reserve = child \? 1 : 0/);
  assert.match(engine, /options\.callLimit - plan\.usage\.calls - starting/);
  assert.match(engine, /pending\.prefix\(parallelism\)/);
  assert.doesNotMatch(engine, /subagents\s*[><]=?\s*3/);
  assert.match(engine, /!child \|\| context\.readOnly\.contains\(name\)/);
  assert.match(bridge, /!child \|\| \(readOnly\.contains\(call.name\) && !approved\)/);
  assert.match(engine, /guard !child, await plan\.permission/);
  assert.match(bridge, /prior\.arguments\.utf8\.elementsEqual\(call.arguments.utf8\)/);
  assert.equal(engine.match(/DirectPlanResponses\.run\(/g)?.length, 1);
  assert.match(engine, /plan\.called\(\)[\s\S]+DirectPlanResponses\.run[\s\S]+plan\.measured/);
  assert.match(agent, /usage\.unmeasured \+= 1[\s\S]+usage\.unmeasured -= 1/);
});

test("one composer, one turn and one thread even when switching how the model is paid", () => {
  const model = kit("ChatModel");
  assert.doesNotMatch(view + entry + source("PersonalPlan/PersonalPlanView.swift"), /text:\s*\$draft|offeredDraft|plan\.send\(/);
  assert.match(view, /ConversationView\(chat: chat\)/);
  assert.match(view, /funding-chatgpt[\s\S]+funding-lukas/);
  assert.match(model, /selectPlanTurn\?\(message\)[\s\S]+await conversation\(about: notice\)/);
  assert.match(model, /if let planTurn \{[\s\S]+planTurn\.run\(id\)[\s\S]+\} else \{[\s\S]+service\.send\(message, to: id\)/);
  assert.match(model, /func resume\(\)[\s\S]+guard !isPlanTurn/);
  assert.match(agent, /conversation: conversation, turn: message\.turn/);
  assert.match(agent, /account\.start\([\s\S]+\.saved\(messageId: context\.savedMessageId\)[\s\S]+account\.finish\(result\)/);
  assert.match(engine, /account\?\.check\(\)[\s\S]+plan\.access\(turn, options\)/);
  assert.doesNotMatch(bridge, /auth\.access|DirectPlanAuth|DirectPlanResponses\.run|\.send\(|access_token:|refresh_token:/);
  assert.match(responses, /part\["file_id"\] == nil, part\["file_url"\] == nil/);
  assert.match(responses, /pdf\.starts\(with: "%PDF-"\.utf8\)/);
});

test("local journal is bound to the verified account, excludes attachments and is erased on logout", () => {
  assert.match(store, /archive\.binding == identity\.binding/);
  assert.match(store, /\.atomic, \.completeFileProtection/);
  assert.match(store, /isExcludedFromBackup = true/);
  const fields = store.slice(store.indexOf("struct DirectPlanMessage"), store.indexOf("struct DirectPlanStore"));
  assert.doesNotMatch(fields, /:\s*Data\b|access_token|refresh_token|base64|image_url|jpeg/);
  assert.match(agent, /question\.user, !answer\.user, question\.turn == answer\.turn/);
  assert.match(agent, /journal\.unfinished = true[\s\S]+try await agent\.answer\(\)/);
  assert.match(source("App/AppState.swift"), /func forget\(\) \{\s+directPlan\.forget\(directProfile\)/);
  assert.match(entry, /DirectPlanAuth\.forget[\s\S]+DirectPlanStore\(scope: scope\)\.erase/);
});

test("background work is opt-in per request and never queues a model replay", () => {
  assert.match(agent, /var useBackground = false/);
  assert.match(agent, /background: useBackground[\s\S]+useBackground = false/);
  assert.match(agent, /if options\.background \{[\s\S]+DirectPlanBackground\(turn: turn\)/);
  assert.match(agent, /options\.background && background\?\.granted == true/);
  assert.match(agent, /currentTurn == turn, running, !Task\.isCancelled/);
  assert.match(background, /request\.strategy = \.fail/);
  assert.match(background, /job\.expirationHandler = [\s\S]+self\.stop\(\)/);
  assert.match(background, /endBackgroundTask\(brief\)/);
  assert.doesNotMatch(background, /DirectPlanResponses|\.send\(|\.execute\(|\.queue\b/);
  assert.match(source("Info.plist"), /directplan\.\*<\/string>/);
});

test("hosted handoff requires single-task consent and a fresh server capability, without a device login in the request", () => {
  const task = kit("CloudPlanTask");
  assert.match(view, /plan\.cloudAvailable \|\| plan\.useCloud[\s\S]+plan-cloud-next/);
  assert.match(agent, /if useCloud \{\s+useCloud = false[\s\S]+return CloudPlanTask\.prepare/);
  assert.match(task, /available && !automaticFallback && code == "chatgpt_cloud_ready"/);
  assert.match(task, /mayStart\(\)[\s\S]+api\.canContinuePlan\(\)[\s\S]+mayStart\(\)[\s\S]+\.start\(request\)/);
  assert.equal(task.match(/\.start\(request\)/g)?.length, 1);
  assert.doesNotMatch(task, /DirectPlanAuth|access_token|refresh_token|DirectPlanResponses|\.send\(/);
  assert.match(kit("LukasCloud"), /\.start\(let request\)[\s\S]+\/handoff/);
});

test("reopening an active plan task reads only its matching status and exposes an exact foreground decision", () => {
  const task = kit("CloudPlanTask"), model = kit("ChatModel");
  assert.match(model, /last\.modell\?\.personalTurn[\s\S]+latest\.matches\(key, saved: last\.id\)[\s\S]+followPlan/);
  assert.match(model, /observer\.route\(initial: snapshot\)/);
  assert.match(task, /action == challenge[\s\S]+answered\.insert\(challenge\.id\)\.inserted/);
  assert.match(task, /guard stopping, submitted else \{ return \}[\s\S]+\.stop\(key\)/);
  assert.match(source("PersonalPlan/CloudTaskCard.swift"), /app\.confirmsWithFaceID[\s\S]+guard visible, item == task\.action[\s\S]+task\.decide/);
});
