// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {parseSensitiveProfile, profileBlocks} from "../../src/lib/sensitive-profile.ts";
for (const value of ["legacy", "", "wallet,browser", "true", " browser", "host"])
  assert.throws(() => parseSensitiveProfile(value));
assert.equal(parseSensitiveProfile(undefined),"legacy");
const allowed = {none:[],browser:["browser_do","browser_uebergabe"],wallet:["wallet"],sandbox:["execute_command","reset_sandbox"]};
for (const [name, tools] of Object.entries(allowed)) {
  const profile = parseSensitiveProfile(name);
  for (const tool of [...Object.values(allowed).flat(), "execute_on_host"])
    assert.equal(profileBlocks(tool,profile),!tools.includes(tool));
  assert.equal(profileBlocks("query_memory",profile),false);
}
