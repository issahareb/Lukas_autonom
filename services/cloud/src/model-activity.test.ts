// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { currentActivity, ModelActivity } from "@workspace/lukas-core/model/model-activity";

const main = { modell: "openai:demo", eigenerServer: false, purpose: "chat", denktiefe: "low" } as const;

test("no dispatch is invented, a replay does not create one either", () => {
  const turn = new ModelActivity();
  assert.equal(turn.begin(main), undefined);
  turn.start(1, () => {});
  assert.equal(turn.close(), undefined);
  assert.equal(turn.begin(main), undefined);
});

test("parallel calls keep dispatch order, tool requests and failed attempts across a handoff", () => {
  const turn = new ModelActivity(), events: string[] = [];
  turn.start(10, e => events.push(e.modelUse.status));
  turn.auto = false;
  turn.begin({ ...main, modell: "google:demo" })!("failed");
  const reply = turn.begin({ ...main, reason: "fallback" })!;
  const helper = turn.begin({ ...main, purpose: "helper", modell: "local:demo" })!;
  helper("returned", ["computer_run", "computer_run"]);
  reply("returned");
  reply("failed");
  const pending = turn.begin({ ...main, purpose: "translate" })!;
  const saved = turn.close()!;
  pending("returned");
  assert.deepEqual(events, ["running", "failed", "running", "running", "returned", "returned", "running"]);
  assert.deepEqual(saved.uses.map(u => [u.index, u.status]), [[1,"failed"],[2,"returned"],[3,"returned"],[4,"unknown"]]);
  assert.deepEqual(saved.uses[2]?.tools, ["computer_run"]);
  assert.equal(saved.uses[1]?.reason, "fallback");
  assert.equal(saved.modell, main.modell);
  assert.equal(saved.auto, false);
});

test("concurrent conversations and disconnected viewers cannot affect one another", async () => {
  await Promise.all([10, 20].map(async id => {
    const turn = new ModelActivity();
    turn.start(id, () => { throw Error("offline"); });
    await turn.run(async () => {
      await Promise.resolve();
      assert.equal(currentActivity(), turn);
      currentActivity()!.begin({ ...main, modell: "local:" + id })!("returned");
    });
    assert.equal(turn.close()?.modell, "local:" + id);
  }));
  assert.equal(currentActivity(), undefined);
});
