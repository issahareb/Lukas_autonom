// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Use a deterministic clock. The German API is still used by older integrations.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  AgentLoop,
  Arbeitsschleife,
  EMERGENCY_BRAKE,
} from "@workspace/lukas-core/agent/agent-loop";
import { agentRounds } from "@workspace/lukas-core/agent/rounds";
import {
  ContextController,
  roundContextSignals,
} from "@workspace/lukas-core/model/context-tier";

const realNow = Date.now;
let now = 1_000_000;
Date.now = () => now;
after(() => {
  Date.now = realNow;
});
process.env.LUKAS_TURN_TOKEN_BUDGET = "10000";
process.env.LUKAS_TURN_MAX_MINUTEN = "0";
process.env.LUKAS_TASK_SECONDS = "0";

test("English names and installed consumers see the same loop and counters", () => {
  assert.equal(AgentLoop, Arbeitsschleife);
  const a = new AgentLoop(),
    b = new Arbeitsschleife();
  assert.equal(a.startedAt, b.begonnen);
  for (let n = 0; n < EMERGENCY_BRAKE; n++) {
    assert.equal(a.canContinue(), b.darfWeiter());
    assert.equal(a.nextRound(), b.naechsteRunde());
    assert.equal(a.roundCount, b.rundenZahl);
    const calls = [
      {
        name: "web_search",
        arguments: JSON.stringify({ query: "monthly fee", page: n % 4 }),
      },
    ];
    assert.deepEqual(a.hints(calls), b.hinweise(calls));
    assert.equal(a.hitRoundLimit(), b.notbremseGriff());
  }
  assert.equal(a.stopReason(), b.abbruchGrund());
  assert.equal(a.canContinue(), false);
  assert.equal(a.hitRoundLimit(), true);
  const c = new AgentLoop();
  c.recordUsage();
  c.recordUsage({ inputTokens: 6400, outputTokens: 1700 });
  assert.equal(c.usedTokens, 8100);
  c.recordUsage({ rein: 1900, raus: 0 });
  assert.equal(c.usedTokens, 10000);
  assert.equal(c.budgetFraction(), 1);
  assert.equal(c.canContinue(), true);
  assert.equal(c.hints([]).length, 1);
  assert.equal(c.hinweise([]).length, 0);
  c.verbucht({ rein: 4800, raus: 200 });
  assert.equal(c.usedTokens, 15000);
  assert.equal(c.budgetFraction(), 1.5);
  assert.equal(c.canContinue(), false);
  assert.equal(c.stopReason(), c.abbruchGrund());
});

test("explicit English progress messages change neither clocks, defaults nor stop decisions", () => {
  process.env.LUKAS_TASK_SECONDS = "600";
  try {
    const de = new AgentLoop(),
      en = new AgentLoop("en");
    const same = { name: "read", arguments: "{}" };
    for (let i = 0; i < 2; i++) assert.deepEqual(en.hints([same]), []);
    assert.match(en.hints([same])[0].content, /same arguments/);
    now += 210_000;
    assert.equal(en.remainingMs(), de.remainingMs());
    assert.match(de.hints([])[0].content, /390 Sekunden/);
    assert.match(en.hints([])[0].content, /390 seconds/);
    assert.deepEqual(en.hints([]), []);
    now += 300_000;
    assert.match(en.hints([])[0].content, /90 seconds/);
    now += 90_000;
    assert.equal(en.canContinue(), false);
    assert.equal(en.stopReason(), "Task deadline reached");
    assert.equal(de.stopReason(), "Aufgabenfrist erreicht");
    const other = new AgentLoop("en");
    other.recordUsage({ inputTokens: 13500, outputTokens: 1500 });
    assert.match(other.hints([])[0].content, /15,000 tokens/);
    assert.match(other.stopReason(), /Budget exhausted/);
  } finally {
    process.env.LUKAS_TASK_SECONDS = "0";
  }
});

test("old subclasses still control budget stops and model registration", async () => {
  class Existing extends AgentLoop {
    tokensSeen = 0;
    verbucht(usage) {
      super.verbucht(usage);
      this.tokensSeen++;
    }
    darfWeiter() {
      return this.tokensSeen < 1;
    }
    hinweise() {
      return [{ role: "system", content: "legacy hint" }];
    }
  }
  const session = new Existing();
  const out = [];
  for await (const step of agentRounds(
    session,
    async (i) => ({
      content: "",
      usage: { rein: 3, raus: 1 },
      toolCalls: [{ id: "sample", name: "list", arguments: "{}" }],
    }),
    undefined,
    2,
  ))
    out.push(step);
  assert.equal(out.length, 1);
  assert.equal(session.tokensSeen, 1);
  assert.equal(session.usedTokens, 4);
  assert.equal(out[0].hinweise[0].content, "legacy hint");
});

test("context signals, spacing, fixed mode and serialized reports stay compatible", () => {
  for (const fixed of [false, true]) {
    const a = new ContextController(fixed),
      b = new ContextController(fixed);
    for (let round = 0; round <= 85; round++) {
      const tools = round % 3 ? ["fetch_url"] : ["lies_ergebnis"];
      const full = round % 9 === 1,
        failed = round % 5;
      const signals = roundContextSignals({
        round,
        tools,
        windowFull: full,
        failedRounds: failed,
      });
      assert.deepEqual(
        signals,
        roundContextSignals({
          runde: round,
          werkzeuge: tools,
          fensterVoll: full,
          fehlrunden: failed,
        }),
      );
      for (const signal of signals)
        assert.equal(a.raiseTier(signal, round), b.melde(signal, round));
      assert.equal(a.setting, b.einstellung);
      assert.equal(a.tier, b.einstellung.stufe);
      assert.deepEqual(a.report(), b.bericht());
    }
    assert.equal(a.tier, fixed ? 0 : 2);
  }
});
