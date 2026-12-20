// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libReviewProbeMessages as localizedCopy } from "../locales/de";
import {
  checkDraft,
  grade,
  learned,
  pickReviewer,
  remember,
} from "./supervision";
import { randomInt, randomUUID } from "node:crypto";
import { REVIEW_MARKER } from "./review-receipt";
import { pool } from "@workspace/db";
import { callLukasModel } from "./ai/model-client";
import assert from "node:assert/strict";

// Synthetic gate. No customer data, history, contacts or action tools.
export async function reviewProbe(options: { allowPaid?: boolean } = {}) {
  if (options.allowPaid !== true) throw new Error("Manual model checks require explicit consent");
  const marker = REVIEW_MARKER;
  const client = await pool.connect();
  try {
    await client.query(
      "CREATE TABLE IF NOT EXISTS lukas_review_checks(marker text PRIMARY KEY, passed_at timestamptz NOT NULL DEFAULT now())",
    );
    if (
      (
        await client.query("SELECT FROM lukas_review_checks WHERE marker=$1", [
          marker,
        ])
      ).rowCount
    ) {
      console.log("Review gate already verified");
      return;
    }
    const configured = (process.env.LUKAS_REVIEW_MODELS || "")
      .split(",")
      .map((x) => x.trim());
    const lua = "openai:gpt-6-luna",
      terra = "openai:gpt-6.1-terra",
      sol = "openai:gpt-6.2-sol";
    const a = randomInt(180, 300),
      b = randomInt(15, 35);
    const task =
      localizedCopy.taskReviewProbeCalculateSum + a + localizedCopy.taskReviewProbe + b + localizedCopy.taskReviewProbeJustNumber;
    const evidence = "Operanden " + a + localizedCopy.taskReviewProbe + b;
    const writer = await callLukasModel({
      route: {
        model: lua.slice(7),
        provider: "openai",
        profile: "fast",
        reason: "Synthetic review gate",
      },
      allowFallback: false,
      messages: [{ role: "user", content: task }],
      tools: [],
      maxTokens: 512,
      signal: AbortSignal.timeout(45000),
    });
    assert(
      writer.content.trim() === String(a + b) &&
        writer.usage &&
        writer.usage.rein > 0,
      "Synthetic author failed",
    );
    console.log("Review gate PASS real author", lua);
    await client.query("BEGIN");
    await client.query(
      "CREATE TEMP TABLE lukas_review_log(scope text,job text,kind text,reviewer text,passed boolean,reason text,routine text[],tokens integer,created_at timestamptz default now(),primary key(scope,job)) ON COMMIT DROP",
    );
    const q = client.query.bind(client);
    const scope = randomUUID();
    const reviewer = await pickReviewer(q, scope, "numbers", configured, [lua]);
    assert(reviewer === terra || reviewer === sol);
    const opposite = reviewer === terra ? sol : terra;
    assert(configured.includes(opposite));
    const [yes, no] = await Promise.all([
      checkDraft({ reviewer, task, evidence, draft: writer.content }),
      checkDraft({
        reviewer: opposite,
        task,
        evidence,
        draft: String(a + b + 20),
      }),
    ]);
    assert(yes.pass && !no.pass, "Reviewer decision incorrect");
    console.log(
      "Review gate PASS correct accepted",
      reviewer,
      "wrong rejected",
      opposite,
    );
    // Replay the validated grade to exercise the promotion threshold without
    // charging repeated requests. The whole ledger is temporary.
    for (let i = 0; i < 3; i++) {
      await remember(q, scope, String(i), "numbers", yes);
      assert.equal(Boolean(await learned(q, scope, "numbers")), i === 2);
    }
    assert.equal(await learned(q, scope + "-other", "numbers"), "");
    assert.throws(() =>
      grade('{"pass":true,"reason":"ok","routine":["shell","scope"]}'),
    );
    await client.query(
      "INSERT INTO lukas_review_checks(marker) VALUES($1) ON CONFLICT DO NOTHING",
      [marker],
    );
    await client.query("COMMIT");
    console.log("Review gate PASS isolation and learning replay");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
