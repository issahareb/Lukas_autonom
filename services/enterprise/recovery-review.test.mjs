// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {evidence} from "./recovery-review.mjs";

const snapshot = "01234567-aaaa-bbbb-cccc-123456789012";
const counts = {users:2, documents:1, events:23};
const receipt = {snapshot, database:"lukas_recovery_"+"a".repeat(24), status:"REVIEW_ONLY", counts:{...counts,marker:1}};
const base = {...counts,snapshot,snapshotAt:"2026-01-01T22:00:00.000Z",startedAt:"2026-01-02T00:00:00.000Z"};
const actual = {...counts,snapshot,held:1,readonly:"on"};
const read = (a,b) => evidence(receipt,{...base,...b},{...actual,...a},"2026-01-02T00:03:00.000Z");
assert.equal(read().snapshotAgeAtStartSeconds,7200);
assert.equal(read().elapsedToInspectionSeconds,180);
assert.equal(read().cutoverApproved,false);
for(const data of [{held:0},{held:2},{readonly:"off"},{snapshot:"wrong"},{events:22},{users:3},{documents:0}])
  assert.throws(()=>read(data));
assert.throws(()=>read({}, {startedAt:base.snapshotAt.replace("2026","2027")}));
