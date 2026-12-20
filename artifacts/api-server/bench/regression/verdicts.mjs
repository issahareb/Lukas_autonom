// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { grade as personal } from "../../src/lib/supervision.ts";
import { grade as enterprise } from "../../../../services/enterprise/runtime/supervision.ts";
const approved = JSON.stringify({
  pass: true,
  reason: "ok",
  routine: ["scope", "outcome"],
});
let failed = 0;
for (const grade of [personal, enterprise]) {
  assert.equal(grade(approved).pass, true);
  for (const payload of [
    approved.replace('"pass":', '"pass":false,"pass":'),
    approved.replace('"reason":', '"re\\u0061son":"contradiction","reason":'),
    approved.replace('"routine":', '"routine":["unknown"],"routine":'),
  ]) {
    try {
      grade(payload);
      failed++;
    } catch {}
  }
}
assert.equal(failed, 0, "Ambiguous reviewer decisions must never pass");
console.log(
  "PASS both editions reject ambiguous outcomes, approval, reasons and routines",
);
