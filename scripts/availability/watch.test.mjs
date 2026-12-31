// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { transition, probe } from "./watch.mjs";

test("third failure, rejected delivery, suppression and recovery", () => {
  let s = {failures:0, alerted:false};
  for (const event of [null,null,"unavailable","unavailable"]) {
    s = transition(s,false);
    assert.equal(s.event,event);
  }
  s.alerted = true;
  assert.equal(transition(s,false).event,null);
  assert.equal(transition(s,true).event,"recovered");
  assert.equal(transition({failures:2, alerted:false},true).failures,0);
});
test("reject a login page, error or a degraded database", async () => {
  const p = new URL("https://example.invalid/api/healthz");
  for (const response of [new Response("<html>"),Response.json({status:"degraded"}),
    Response.json({status:"ok"},{status:503})])
    assert.equal(await probe(p,async () => response),false);
  assert.equal(await probe(p,async () => Response.json({status:"ok"})),true);
  assert.equal(await probe(new URL("/health",p),async () => Response.json({ok:true,runtime:"lukas"})),true);
});
