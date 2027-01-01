// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import { withResultStore, storeResult, searchResult, revokeToolResults } from "./ai/result-store";

test("search cannot recover an expired, nested or revoked original",async()=>{
  await withResultStore(async()=>{
    const text="secret-fixture-"+ "a".repeat(9000);
    const id=storeResult(text,Date.now(),"browse_page");
    assert.ok(id);
    const read=()=>searchResult(id,["secret-fixture"],0,"");
    assert.match(await read(),/secret-fixture/);
    await withResultStore(async()=>assert.doesNotMatch(await read(),/secret-fixture/));
    const pending=read();
    revokeToolResults(new Set(["browse_page"]),[]);
    assert.doesNotMatch(await pending,/secret-fixture/);
    assert.doesNotMatch(await read(),/secret-fixture/);
    const old=storeResult(text+"expired",0,"fetch_url");
    assert.doesNotMatch(await searchResult(old,["secret-fixture"],0,""),/secret-fixture/);
  });
});
