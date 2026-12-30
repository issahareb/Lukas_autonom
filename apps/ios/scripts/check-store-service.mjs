// SPDX-License-Identifier: AGPL-3.0-only
// Only for the disposable local mail, DB and model fixtures in live-check.mjs.
import assert from "node:assert/strict";
import { readFile, unlink } from "node:fs/promises";
const { LUKAS_TEST_CLOUD: url, LUKAS_TEST_MAIL: mailbox } = process.env;
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.match(mailbox, /\/code\.txt$/);
let token;
async function request(path, method = "GET", data, expected = 200) {
  const r = await fetch(url + "/api" + path, { method, redirect: "error", headers: {
    "Content-Type":"application/json", ...(token ? {Authorization:"Bearer " + token} : {}) }, body: JSON.stringify(data) });
  assert.equal(r.status, expected, path);
  if (expected === 204) return;
  return r.headers.get("content-type").includes("event-stream") ? r.text() : r.json();
}
const offer = await request("/cloud");
assert.equal(offer.storePolicy,1);
assert.equal(offer.signIn.invite,false);
for(const lang of ["de","en"]) {
  token=undefined;
  const email = "media-" + lang + "@example.com";
  await request("/cloud/sign-in/email","POST",{email},204);
  const code = await readFile(mailbox,"utf8");
  await unlink(mailbox);
  token = (await request("/cloud/sign-in/code","POST",{email,code})).token;
  const providers = (await request("/lukas/ki/zugaenge")).zugaenge.map(p=>p.id);
  const id = (await request("/anthropic/conversations","POST",{title:"Chat"},201)).id;
  const chat = "/anthropic/conversations/" + id + "/messages";
  const q = {sprache:lang,content:lang==="de"?"Was passt zu frischem Brot?":"What goes well with fresh bread?"};
  await request(chat,"POST",q,409);
  await request("/cloud/permission","PUT",{providers},204);
  const reply=await request(chat,"POST",q);
  assert.match(reply,lang==="de"?/Rosmarin/:/rosemary/);
  await request("/cloud/permission","DELETE",undefined,204);
  await request(chat,"POST",q,409);
  const saved=await request("/cloud/export");
  assert.equal(saved.account.ai_scope,null);
  assert.equal(saved.conversations[0].messages.length,2);
  await request("/cloud/account","DELETE");
  await request("/cloud/account","GET",undefined,401);
  console.log(lang + " • store login, scope, chat fixture, revocation, export and deletion passed");
}
