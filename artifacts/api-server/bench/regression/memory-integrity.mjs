// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, [
      "--import",
      "tsx",
      fileURLToPath(import.meta.url),
      "worker",
    ]);
    const summary = report
      .split("\n")
      .filter((line) => line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_BACKGROUND_PAUSED: "true",
  });
  const { pool } = await import("@workspace/db");
  const q = (query, args) => pool.query(query, args);
  const failures = [];
  const check = async (label, run) => {
    try {
      await run();
      console.log("PASS", label);
    } catch (err) {
      failures.push(label + ": " + String(err.message).slice(0, 128));
    }
  };
  try {
    const { executeLukasTool: dispatch } =
      await import("../../src/lib/lukas-tools.ts");
    const { upsertClaim, verifyClaim } =
      await import("../../src/lib/memory-writer.ts");
    const { searchMemory, memoryContextFor } =
      await import("../../src/lib/memory-retrieval.ts");
    const { rememberUserMessage } =
      await import("../../src/lib/conversation-memory.ts");
    const record = (subject, value, sourceId) =>
      upsertClaim({
        subject,
        predicate: "colour",
        value,
        sourceType: "fixture",
        sourceId,
      });
    const save = async (content) =>
      (
        await q(
          "INSERT INTO lukas_memories(content,category,importance) VALUES($1,'fact',9) RETURNING id",
          [content],
        )
      ).rows[0].id;
    const matches = async (term) =>
      (await searchMemory(term, 40)).map((r) => r.text).join("\n");
    await q("INSERT INTO lukas_conversations(id,title) VALUES (17,'Private')");
    await check(
      "concurrent observations count distinct sources once",
      async () => {
        await q(
          "CREATE FUNCTION slow_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.12); RETURN NEW; END; $$; CREATE TRIGGER slow_claim BEFORE INSERT ON lukas_claims FOR EACH ROW EXECUTE FUNCTION slow_insert()",
        );
        try {
          await Promise.all(
            Array.from({ length: 12 }, (_, i) =>
              record("Nimbus", "Cerulean", "s" + (i % 2)),
            ),
          );
        } finally {
          await q("DROP TRIGGER slow_claim ON lukas_claims");
        }
        const { rows } = await q(
          "SELECT status,corroborations FROM lukas_claims WHERE subject='nimbus'",
        );
        assert.deepEqual(rows, [{ status: "corroborated", corroborations: 2 }]);
      },
    );
    await check(
      "a retracted value cannot be reopened by a new observation or late verifier",
      async () => {
        const initial = await record("Frostfeld", "Retired-887", "before");
        await q("UPDATE lukas_claims SET status='retracted' WHERE id=$1", [
          initial.id,
        ]);
        await record("Frostfeld", "Retired-887", "retry");
        await record("Frostfeld", "New-246", "after");
        await verifyClaim(initial.id);
        const hits = await matches("Frostfeld");
        assert.ok(hits.includes("New-246") && !hits.includes("Retired-887"));
        const prior = (
          await q("SELECT status FROM lukas_claims WHERE id=$1", [initial.id])
        ).rows[0];
        assert.equal(prior.status, "retracted");
      },
    );
    await check(
      "concurrent corrections publish just one successor and preserve its chain",
      async () => {
        const id = await save("Silberfarn product class LEGACY-188");
        const results = await Promise.allSettled(
          Array.from({ length: 7 }, (_, i) =>
            dispatch(
              "save_memory",
              {
                content: "Silberfarn product class current-" + i,
                category: "fact",
                ersetzt: id,
              },
              { ownerDashboard: true, conversationId: 17 },
            ),
          ),
        );
        const { rows } = await q(
          "SELECT id,gueltig_bis,ersetzt_durch FROM lukas_memories WHERE content LIKE 'Silberfarn%' ORDER BY id",
        );
        assert.equal(
          rows.length,
          2,
          "discarded edits must not turn into new facts",
        );
        assert.ok(
          rows[0].gueltig_bis &&
            !rows[1].gueltig_bis &&
            rows[0].ersetzt_durch === rows[1].id,
        );
        assert.equal(
          results.filter(
            (r) => r.status === "fulfilled" && /#\d+/.test(r.value),
          ).length,
          1,
        );
        const hits = await matches("Silberfarn");
        assert.ok(!hits.includes("LEGACY") && hits.includes("current-"));
      },
    );
    await check("a failed edit cannot leave two current facts", async () => {
      const id = await save("Opalhain value current");
      await q(
        "CREATE FUNCTION fail_close() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture failure'; END; $$; CREATE TRIGGER break_correction BEFORE UPDATE ON lukas_memories FOR EACH ROW EXECUTE FUNCTION fail_close()",
      );
      try {
        await assert.rejects(
          dispatch(
            "save_memory",
            { content: "Opalhain value orphan", ersetzt: id },
            { ownerDashboard: true, conversationId: 17 },
          ),
        );
      } finally {
        await q("DROP TRIGGER break_correction ON lukas_memories");
      }
      assert.equal(
        (
          await q(
            "SELECT id FROM lukas_memories WHERE content LIKE 'Opalhain%'",
          )
        ).rowCount,
        1,
      );
    });
    await check(
      "isolated tasks cannot search or populate private memory",
      async () => {
        await save("Wolkengarten private schedule GX-92244");
        process.env.LUKAS_ISOLATED_WORKSPACE = "workspace";
        try {
          await rememberUserMessage(
            "IsolationMarker documented in a synthetic benchmark",
          );
          assert.deepEqual(await searchMemory("Wolkengarten"), []);
          assert.equal(
            (
              await q(
                "SELECT id FROM lukas_memories WHERE content LIKE '%IsolationMarker%'",
              )
            ).rowCount,
            0,
          );
        } finally {
          delete process.env.LUKAS_ISOLATED_WORKSPACE;
        }
        assert.match(await matches("Wolkengarten"), /GX-92244/);
      },
    );
    await check(
      "source labels survive a correction, dates are visible and deleted records stay absent",
      async () => {
        const id = await save("Sommerhain external rate R-4018");
        await q("UPDATE lukas_memories SET category='moltbook' WHERE id=$1", [
          id,
        ]);
        await dispatch(
          "save_memory",
          {
            content: "Sommerhain updated rate R-4020",
            category: "fact",
            ersetzt: id,
          },
          { ownerDashboard: true, conversationId: 17 },
        );
        const hits = await searchMemory("Sommerhain");
        const fresh = hits.find((row) => row.text.includes("R-4020"));
        assert.ok(
          fresh?.observedAt instanceof Date && /moltbook/i.test(fresh.text),
        );
        assert.ok(!hits.some((row) => row.text.includes("R-4018")));
        assert.equal(fresh.external,true);
        const {hasRecentExternalSource}=await import("../../src/lib/policy.ts");
        const ctx={conversationId:17,ownerDashboard:true};
        await q("DELETE FROM lukas_source_marks");
        await dispatch("query_memory",{query:"Sommerhain"},ctx);
        assert.equal(await hasRecentExternalSource(17),true);
        assert.equal(await hasRecentExternalSource(18),false);
        assert.equal((await q("SELECT count(*)::int AS n FROM lukas_source_marks WHERE scope='chat:17'")).rows[0].n,1);
        await dispatch("save_memory",{content:"Test derivative",category:"fact"},ctx);
        assert.equal((await q("SELECT category FROM lukas_memories WHERE content='Test derivative'")).rows[0].category,"external");
        await assert.rejects(memoryContextFor("Sommerhain",6,async()=>{throw Error("marker unavailable");}),/marker unavailable/);
        await q("DELETE FROM lukas_memories WHERE id=$1", [fresh.id]);
        assert.doesNotMatch(await matches("Sommerhain"), /R-4018|R-4020/);
      },
    );
    await check("copied chat and import origins survive repeated corrections in another scope",async()=>{
      const {publishMemory}=await import("../../src/lib/memory-revisions.ts");
      for(const category of ["conversation","import"]){
        const id=await save("Archipelago original "+category);
        await q("UPDATE lukas_memories SET category=$1 WHERE id=$2",[category,id]);
        let previous=id;
        for(const name of ["first","second"]){
          const replacement=await publishMemory({content:"Archipelago "+name+" "+category,category:"fact",ersetzt:previous},false);
          const current=(await q("SELECT id,category FROM lukas_memories WHERE ersetzt_durch IS NULL AND content=$1",["Archipelago "+name+" "+category])).rows[0];
          assert.equal(current?.category,"external");
          assert.equal(replacement.replaced,previous);
          assert.equal(replacement.id,current.id);
          previous=replacement.id;
        }
        assert.equal((await searchMemory("Archipelago",40)).find(row=>row.kind==="memory" && row.id===previous)?.external,true);
      }
    });
    await check("old external chats and derived summaries regain source checks on recall", async () => {
      await q("INSERT INTO lukas_messages(conversation_id,role,content) VALUES (17,'assistant','Tamarindbank estimate for the orchard')");
      await q("UPDATE lukas_source_marks SET last_read=now()-interval '10 days' WHERE conversation_id=17");
      const chat = (await searchMemory("Tamarindbank")).find(r=>r.kind==="conversation");
      assert.equal(chat?.external,true);
      await q("INSERT INTO lukas_episodes(kind,summary) VALUES ('reflection','Birchfield estimate for the orchard')");
      const summary = (await searchMemory("Birchfield")).find(r=>r.kind==="episode");
      assert.equal(summary?.external,true);
      await assert.rejects(memoryContextFor("Birchfield",6,async()=>{throw Error("marker unavailable");}),/marker unavailable/);
    });
    await check(
      "credentials are excluded from learning and future retrieval",
      async () => {
        const secret = "sk-" + "synthetic".repeat(4);
        const note = "Lindenhaus email configuration " + secret;
        await rememberUserMessage(note);
        await q(
          "INSERT INTO lukas_messages(conversation_id,role,content) VALUES (17,'user',$1)",
          [note],
        );
        assert.ok(!(await matches("Lindenhaus")).includes(secret));
        assert.equal(
          (
            await q("SELECT id FROM lukas_memories WHERE content LIKE $1", [
              "%" + secret + "%",
            ])
          ).rowCount,
          0,
        );
      },
    );
    await check(
      "a record deleted during query embedding cannot enter the answer",
      async () => {
        const id = await save("Waldhain secret delivery QZ-9211");
        const oldFetch = globalThis.fetch;
        process.env.VOYAGE_API_KEY = "fixture";
        let seen = false;
        globalThis.fetch = async (target) => {
          assert.equal(
            String(target),
            "https://api.voyageai.com/v1/embeddings",
          );
          seen = true;
          await q("DELETE FROM lukas_memories WHERE id=$1", [id]);
          return Response.json({ data: [{ index: 0, embedding: [1, 0, 0] }] });
        };
        try {
          const answer = await matches("Waldhain");
          assert.ok(seen);
          assert.ok(!answer.includes("QZ-9211"));
        } finally {
          delete process.env.VOYAGE_API_KEY;
          globalThis.fetch = oldFetch;
        }
      },
    );
    await check(
      "retains contradictory status and abstains on missing task IDs",
      async () => {
        await record("Osthang", "red", "vendor");
        await record("Osthang", "amber", "bill");
        const text = await memoryContextFor("Osthang");
        assert.match(text, /widersprüchlich/i);
        assert.equal(
          await memoryContextFor("What is the status for PR #79265?"),
          "",
        );
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Memory revision and scope regressions");
}
