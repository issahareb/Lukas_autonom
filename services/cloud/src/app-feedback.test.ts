// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { appFeedback } from "@workspace/lukas-core/app-feedback";

test("comment keeps line breaks and emoji, context may be entirely absent",()=>{
  const entry={request:"db196593-fa2a-4f69-847a-59c4f245192e",body:"Gedanke\n→ 💡"};
  assert.deepEqual(appFeedback({...entry,chat:"discard",account:"not used"}),{...entry,screen:"",action:"",build:""});
  assert.ok(appFeedback({...entry,screen:"chat",action:"upload",build:"12.1"}));
  for(const change of [{body:"  "},{body:"x".repeat(12001)},{body:"\0"},{request:"bad"},
    {action:"send"},{screen:"https://private"},{screen:"chat",action:"free text"},{build:"url"}])
      assert.equal(appFeedback({...entry,...change}),undefined);
});
