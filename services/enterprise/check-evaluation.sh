#!/usr/bin/env bash
# A fresh project uses the previously built immutable image. No provider calls.
set -euo pipefail
export EVAL_TENANT=checkeval$(openssl rand -hex 8) EVAL_PORT=0
export EVAL_DB_PASSWORD=$(openssl rand -hex 32)
export EVAL_IMAGE=${EVAL_IMAGE:-lukas-enterprise:integration}
export EVAL_MODELS=local:qwen
export EVAL_EXPIRES_AT=$(node -p "new Date(Date.now()+86400000).toISOString()")
code=$(openssl rand -hex 32)
export EVAL_BOOTSTRAP_SHA256=$(printf %s "$code" | openssl dgst -sha256 -r | cut -d' ' -f1)
stack(){ docker compose -f services/enterprise/compose.evaluation.yaml -p "$EVAL_TENANT" "$@"; }
cleanup(){ stack down -v; }
trap cleanup EXIT
stack up -d --wait --no-build --wait-timeout 160
test "$(docker inspect --format '{{.Image}}' "$(stack ps -q runtime)")" = "$(docker image inspect --format '{{.Id}}' "$EVAL_IMAGE")"
printf %s "$code" | stack exec -T runtime node --input-type=module -e '
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const api=a=>"http://127.0.0.1:3000/api/"+a;
const body=JSON.stringify({code:readFileSync(0,"utf8")});
const activate=()=>fetch(api("activate"),{body,method:"POST",headers:{"content-type":"application/json"}});
const response=await activate();
assert.equal(response.status,200);
assert.equal((await activate()).status,401);
const cookie=response.headers.get("set-cookie").split(";")[0];
const state=await (await fetch(api("state"),{headers:{cookie}})).json();
assert.equal(state.users.length,1);
assert.equal(state.docs.length,2);
assert.equal(state.jobs.length,0);
assert.equal(state.limits.runsPerUserDay,10);
assert.equal(state.limits.accounts,11);
assert.equal(state.limits.totalRunsPerDay,40);
assert.equal(state.limits.maxModelRounds,6);
assert.equal(state.limits.tokensPerRun,12000);
assert.ok(!state.connections.mail&&!state.connections.computer&&!state.slack);
assert.ok(state.release);
console.log("PASS isolated evaluation, owner activation, replay, two public sources, quotas, disconnected services, revision",state.release);
'
