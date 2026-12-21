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
    const { default: express } = await import("express");
    const { once } = await import("node:events");
    const operator = "test-dashboard-owner";
    Object.assign(process.env, {
      LUKAS_API_TOKEN: operator,
      GITHUB_TOKEN: "offline-only",
      LUKAS_SELF_PATCH_BRANCH: "main",
    });
    const { default: proposals } =
      await import("../../src/routes/proposals.ts");
    const { lukasAuth } = await import("../../src/middlewares/auth.ts");
    const app = express();
    app.use(express.json(), lukasAuth, proposals);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url =
      "http://127.0.0.1:" + server.address().port + "/lukas/proposals";
    const http = globalThis.fetch;
    const post = (id, action, body = {}, access = operator) =>
      http(`${url}/${id}/${action}`, {
        method: "POST",
        headers: {
          ...(access ? { Authorization: "Bearer " + access } : {}),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const writes = [];
    const reads = [];
    const root = "https://api.github.com/repos/example/project";
    const hash = (n) => String(n).repeat(40);
    const branches = new Map();
    const pulls = new Map();
    let mode;
    const fixture = async (extra = {}) => {
      const {
        rows: [row],
      } = await q(
        `INSERT INTO lukas_code_proposals
        (repo, title, summary, reasoning, files, base_commit)
        VALUES ('example/project','Add unit tests','Check input','Quality',$1,$2) RETURNING id`,
        [
          JSON.stringify([
            {
              path: "sample.ts",
              content: "return true",
              baseSha: hash(1),
              ...extra,
            },
          ]),
          hash(2),
        ],
      );
      writes.length = reads.length = 0;
      mode = "ok";
      return row.id;
    };
    const state = async (id) =>
      (await q("SELECT * FROM lukas_code_proposals WHERE id=$1", [id])).rows[0];
    const hit = async () => new Promise((resolve) => setTimeout(resolve, 35));
    const reply = (value, status = 200) => Response.json(value, { status });
    globalThis.fetch = async (href, options = {}) => {
      assert.equal(typeof href, "string");
      assert.ok(
        href === root || href.startsWith(root + "/"),
        "Unexpected external request",
      );
      const path = href.slice(root.length);
      if (options.method === "GET") {
        reads.push(path);
        if (path === "")
          return reply({
            default_branch: mode === "new-base" ? "next" : "trunk",
          });
        if (path === "/git/ref/heads/trunk")
          return reply({ object: { sha: hash(2) } });
        if (path.startsWith("/contents/sample.ts")) {
          if (mode === "busy")
            return reply({ message: "synthetic-limit" }, 503);
          if (mode === "missing") return reply({ message: "not found" }, 404);
          return reply({ sha: mode === "changed" ? hash(9) : hash(1) });
        }
        if (path === "/git/commits/" + hash(2))
          return reply({ tree: { sha: hash(3) } });
        if (path.startsWith("/git/ref/heads/")) {
          const ref = decodeURIComponent(path.slice("/git/ref/heads/".length));
          return branches.has(ref)
            ? reply({
                ref: "refs/heads/" + ref,
                object: { sha: branches.get(ref) },
              })
            : reply({}, 404);
        }
        if (path.startsWith("/pulls?")) {
          const ref = new URL(href).searchParams.get("head")?.split(":")[1];
          return reply(pulls.has(ref) ? [pulls.get(ref)] : []);
        }
        throw new Error("Unexpected read " + path);
      }
      assert.equal(options.method, "POST");
      const body = JSON.parse(options.body);
      writes.push(path);
      if (path === "/git/trees") {
        if (mode === "no-tree") return reply({}, 403);
        await hit();
        return reply({ sha: hash(4) }, 201);
      }
      if (path === "/git/commits" && mode === "before-ref")
        process.kill(process.pid, "SIGKILL");
      if (path === "/git/commits") return reply({ sha: hash(5) }, 201);
      if (path === "/git/refs") {
        const name = body.ref.slice("refs/heads/".length);
        if (branches.has(name))
          return reply({ message: "already exists" }, 422);
        if (mode === "after-ref" || mode === "after-pull") {
          await q("INSERT INTO simulated_branch_effects VALUES ($1,$2)", [
            name,
            body.sha,
          ]);
          if (mode === "after-ref") process.kill(process.pid, "SIGKILL");
        }
        branches.set(name, body.sha);
        if (mode === "lost") throw new Error("Indeterminate");
        return reply(
          {
            ref: body.ref,
            object: { sha: mode === "wrong" ? hash(8) : body.sha },
          },
          201,
        );
      }
      if (path === "/pulls") {
        if (mode === "denied")
          return reply({ message: "diagnostic-detail-for-log-only" }, 403);
        const pr = {
          html_url: "https://github.com/example/project/pull/42",
          number: 42,
          head: {
            ref: body.head,
            sha: branches.get(body.head),
            repo: { full_name: "example/project" },
          },
          base: { ref: body.base, repo: { full_name: "example/project" } },
        };
        if (mode === "foreign")
          pr.html_url = "https://github.com/other/project/pull/42";
        if (mode === "stale-pr") pr.head.sha = hash(7);
        if (mode === "fork") pr.head.repo.full_name = "someone/project";
        if (mode === "other-base") pr.base.ref = "unrelated";
        if (mode === "after-pull") {
          await q("CREATE TABLE simulated_pulls(ref text, document jsonb)");
          await q("INSERT INTO simulated_pulls VALUES($1,$2)", [body.head, pr]);
          process.kill(process.pid, "SIGKILL");
        }
        pulls.set(body.head, pr);
        return reply(pr, 201);
      }
      throw new Error("Unexpected write " + path);
    };
    try {
      if (process.argv[2] === "crash") {
        mode = process.argv[3];
        await post(Number(process.argv[4]), "accept");
        throw new Error("Missing simulated process interruption");
      }
      await check(
        "a process exit before or after creating a branch does not dispatch the reference again",
        async () => {
          await q("CREATE TABLE simulated_branch_effects (ref text, sha text)");
          for (const cut of ["before-ref", "after-ref", "after-pull"]) {
            const id = await fixture();
            runInFixture(
              process.env.DATABASE_URL,
              [
                "--import",
                "tsx",
                fileURLToPath(import.meta.url),
                "crash",
                cut,
                String(id),
              ],
              { signal: "SIGKILL", timeout: 12000 },
            );
            const interrupted = await state(id);
            assert.equal(interrupted.status, "applying");
            const ref = "lukas/vorschlag-" + id;
            const effects = await q(
              "SELECT sha FROM simulated_branch_effects WHERE ref=$1",
              [ref],
            );
            assert.equal(effects.rowCount, cut === "before-ref" ? 0 : 1);
            assert.equal((await post(id, "accept")).status, 409);
            assert.equal((await post(id, "check")).status, 409);
            await q(
              "UPDATE lukas_code_proposals SET decided_at=now()-interval '1 hour' WHERE id=$1",
              [id],
            );
            if (cut !== "before-ref") {
              assert.equal(interrupted.submission.commit, effects.rows[0].sha);
              branches.set(ref, effects.rows[0].sha);
              if (cut === "after-pull") {
                const entry = await q(
                  "SELECT document FROM simulated_pulls WHERE ref=$1",
                  [ref],
                );
                assert.equal(entry.rowCount, 1);
                pulls.set(ref, entry.rows[0].document);
              }
            }
            assert.equal((await post(id, "check")).status, 200);
            const saved = await state(id);
            assert.equal(
              saved.status,
              cut === "before-ref" ? "pending" : "accepted",
            );
            assert.equal(
              saved.pull_request_url,
              cut === "after-pull"
                ? "https://github.com/example/project/pull/42"
                : null,
            );
            assert.deepEqual(writes, []);
          }
        },
      );
      await check(
        "a legacy pending row with a branch link cannot be treated as unpublished",
        async () => {
          const id = await fixture();
          await q(
            "UPDATE lukas_code_proposals SET branch_name=$1 WHERE id=$2",
            ["lukas/vorschlag-" + id, id],
          );
          const records = await (
            await http(url, {
              headers: { Authorization: "Bearer " + operator },
            })
          ).json();
          assert.equal(records.find((s) => s.id === id).status, "uncertain");
          for (const decision of ["accept", "reject", "revise", "check"])
            assert.equal(
              (
                await post(
                  id,
                  decision,
                  decision === "check" ? {} : { comment: "reason" },
                )
              ).status,
              409,
            );
          assert.deepEqual([...reads, ...writes], []);
        },
      );
      await check(
        "a changed default branch cannot silently retarget an approval",
        async () => {
          await fixture();
          delete process.env.LUKAS_SELF_PATCH_BRANCH;
          const { createProposal } = await import("../../src/lib/proposals.ts");
          try {
            const created = await createProposal({
              repo: "example/project",
              title: "Pin the origin",
              summary: "Change one file",
              reasoning: "Quality",
              files: [{ path: "sample.ts", content: "return false" }],
            });
            const records = await (
              await http(url, {
                headers: { Authorization: "Bearer " + operator },
              })
            ).json();
            assert.equal(
              records.find((s) => s.id === created.id).targetBranch,
              "trunk",
            );
            assert.ok(reads.includes("/contents/sample.ts?ref=" + hash(2)));
            mode = "new-base";
            assert.equal(
              (await post(created.id, "accept", { targetBranch: "trunk" }))
                .status,
              409,
            );
            assert.deepEqual(writes, []);
            mode = "ok";
            assert.equal(
              (await post(created.id, "accept", { targetBranch: "trunk" }))
                .status,
              200,
            );
            const pull = pulls.get("lukas/vorschlag-" + created.id);
            assert.equal(pull?.base.ref, "trunk");
            assert.equal((await state(created.id)).status, "accepted");
          } finally {
            process.env.LUKAS_SELF_PATCH_BRANCH = "main";
          }
        },
      );
      await check(
        "a refused or missing tree never leaves a visible branch or a stale claim",
        async () => {
          const id = await fixture();
          mode = "no-tree";
          const r = await post(id, "accept");
          assert.equal(r.status, 502);
          const row = await state(id);
          assert.equal(row.status, "pending");
          assert.equal(row.submission, null);
          assert.deepEqual(writes, ["/git/trees"]);
          mode = "ok";
          assert.equal((await post(id, "accept")).status, 200);
          assert.equal((await state(id)).status, "accepted");
        },
      );
      await check(
        "a worker that lost an unpublished claim cannot post the reference",
        async () => {
          const id = await fixture();
          await q(`CREATE FUNCTION refuse_intent() RETURNS trigger LANGUAGE plpgsql AS $guard$
          BEGIN IF NEW.submission IS NOT NULL THEN RETURN NULL; END IF; RETURN NEW; END; $guard$`);
          await q(
            "CREATE TRIGGER pause_write BEFORE UPDATE ON lukas_code_proposals FOR EACH ROW EXECUTE FUNCTION refuse_intent()",
          );
          try {
            const r = await post(id, "accept");
            assert.equal(r.status, 409);
            assert.equal((await state(id)).status, "applying");
            assert.deepEqual(writes, ["/git/trees", "/git/commits"]);
          } finally {
            await q("DROP TRIGGER pause_write ON lukas_code_proposals");
          }
        },
      );
      await check(
        "a pull URL cannot designate a different repository, branch or commit",
        async () => {
          for (const detail of ["foreign", "stale-pr", "fork", "other-base"]) {
            const id = await fixture();
            mode = detail;
            const response = await post(id, "accept");
            assert.equal(response.status, 200);
            const result = await response.json();
            assert.equal(result.status, "accepted");
            assert.equal(result.pullRequestUrl, null);
            assert.equal((await post(id, "check")).status, 409);
            assert.equal(writes.length, 4);
          }
        },
      );
      await check(
        "an old attempt with no publication record cannot be verified against a different repository",
        async () => {
          const id = await fixture();
          const observation = {
            repository: "other/project",
            target: "main",
            branch: "lukas/vorschlag-" + id,
            commit: hash(5),
          };
          await q(
            "UPDATE lukas_code_proposals SET status='uncertain',submission=$2 WHERE id=$1",
            [id, observation],
          );
          assert.equal((await post(id, "check")).status, 409);
          assert.deepEqual([...reads, ...writes], []);
        },
      );
      await check("only the authenticated operator can decide", async () => {
        const id = await fixture();
        for (const action of ["accept", "revise", "reject"])
          assert.equal((await post(id, action, {}, null)).status, 401);
        assert.equal((await state(id)).status, "pending");
        assert.deepEqual([...reads, ...writes], []);
      });
      await check(
        "malformed and cropped IDs cannot designate a proposal",
        async () => {
          const errors = [];
          for (const action of ["accept", "revise", "reject"]) {
            for (const invalid of [
              (i) => i + ".9",
              (i) => i + "suffix",
              (i) => "0" + i,
              (i) => "+" + i,
              (i) => "%20" + i,
              () => "2147483648",
              () => "0",
            ]) {
              const id = await fixture();
              const r = await post(invalid(id), action, { comment: "reason" });
              if (
                r.status !== 400 ||
                (await state(id)).status !== "pending" ||
                writes.length ||
                reads.length
              )
                errors.push([action, invalid(id), r.status, writes.length]);
            }
          }
          assert.deepEqual(errors, []);
        },
      );
      await check(
        "a revision needs a valid comment and a decision is final",
        async () => {
          for (const action of ["revise", "reject"]) {
            const id = await fixture();
            for (const comment of [
              undefined,
              "  ",
              false,
              ["no"],
              "X".repeat(4001),
            ]) {
              assert.equal((await post(id, "revise", { comment })).status, 400);
            }
            assert.equal(
              (await post(id, action, { comment: "  original  " })).status,
              200,
            );
            const decided = await state(id);
            assert.equal(
              decided.status,
              action === "revise" ? "revision" : "rejected",
            );
            assert.equal(decided.comment, "original");
            for (const stale of ["reject", "revise", "accept"]) {
              assert.equal(
                (await post(id, stale, { comment: "overwritten" })).status,
                409,
              );
            }
            assert.deepEqual(await state(id), decided);
            assert.deepEqual([...reads, ...writes], []);
          }
        },
      );
      await check(
        "an accepted change has one branch, one PR and one durable decision",
        async () => {
          const id = await fixture();
          const response = await post(id, "accept", { comment: "Looks good" });
          assert.equal(response.status, 200);
          const result = await response.json();
          assert.equal(result.status, "accepted");
          assert.equal(result.branchName, "lukas/vorschlag-" + id);
          assert.equal(
            result.pullRequestUrl,
            "https://github.com/example/project/pull/42",
          );
          assert.equal(result.comment, "Looks good");
          assert.equal(result.targetBranch, "main");
          assert.deepEqual(writes, [
            "/git/trees",
            "/git/commits",
            "/git/refs",
            "/pulls",
          ]);
          const snapshot = await state(id);
          assert.equal((await post(id, "reject")).status, 409);
          assert.deepEqual(await state(id), snapshot);
        },
      );
      await check(
        "simultaneous accepts start only one GitHub write sequence",
        async () => {
          const id = await fixture();
          const responses = await Promise.all(
            Array.from({ length: 8 }, () => post(id, "accept")),
          );
          assert.deepEqual(writes, [
            "/git/trees",
            "/git/commits",
            "/git/refs",
            "/pulls",
          ]);
          assert.deepEqual(
            responses.map((r) => r.status).sort(),
            [200, 409, 409, 409, 409, 409, 409, 409],
          );
          assert.equal((await state(id)).status, "accepted");
        },
      );
      await check(
        "a stale rejection cannot overtake the branch creation",
        async () => {
          const id = await fixture();
          const pending = post(id, "accept");
          while (!writes.length) {
            const winner = await Promise.race([
              pending.then(() => true),
              new Promise((resolve) => setTimeout(() => resolve(false), 2)),
            ]);
            if (winner) break;
          }
          const reject = await post(id, "reject");
          const accept = await pending;
          assert.equal(reject.status, 409);
          assert.equal(accept.status, 200);
          assert.equal((await state(id)).status, "accepted");
        },
      );
      await check(
        "a refused GitHub lookup is not evidence that a path is new",
        async () => {
          const id = await fixture({ baseSha: null });
          mode = "busy";
          const r = await post(id, "accept");
          assert.deepEqual(writes, []);
          assert.equal((await state(id)).status, "pending");
          assert.equal(r.ok, false);
          assert.doesNotMatch(await r.text(), /synthetic-limit/);
        },
      );
      await check(
        "a genuine new file still works and an edited file goes back for review",
        async () => {
          const id = await fixture({ baseSha: null });
          mode = "missing";
          assert.equal((await post(id, "accept")).status, 200);
          assert.equal((await state(id)).status, "accepted");
          const next = await fixture();
          mode = "changed";
          assert.equal((await post(next, "accept")).status, 200);
          assert.equal((await state(next)).status, "revision");
          assert.deepEqual(writes, []);
        },
      );
      await check(
        "a lost reference acknowledgement can never authorize a second write",
        async () => {
          const id = await fixture();
          mode = "lost";
          await post(id, "accept");
          const before = await state(id);
          const attempts = [...writes];
          await post(id, "accept");
          assert.deepEqual(writes, attempts);
          assert.equal(before.status, "uncertain");
          assert.deepEqual(await state(id), before);
        },
      );
      await check(
        "a mismatched reference cannot create a PR or be marked accepted",
        async () => {
          const id = await fixture();
          mode = "wrong";
          await post(id, "accept");
          assert.equal((await state(id)).status, "uncertain");
          assert.equal(writes.includes("/pulls"), false);
        },
      );
      await check(
        "a confirmed branch survives an unconfirmed PR without returning provider details",
        async () => {
          const id = await fixture();
          mode = "denied";
          const r = await post(id, "accept");
          const body = await r.json();
          assert.equal(body.status, "accepted");
          assert.equal(body.branchName, "lukas/vorschlag-" + id);
          assert.equal(body.pullRequestUrl, null);
          assert.doesNotMatch(
            JSON.stringify(body),
            /diagnostic-detail-for-log-only/,
          );
        },
      );

      await check(
        "an authorized recheck recovers only the stored commit without publishing a PR",
        async () => {
          const id = await fixture();
          mode = "lost";
          await post(id, "accept");
          const attempts = [...writes];
          assert.equal((await post(id, "check", {}, null)).status, 401);
          assert.equal((await post(id, "check", { sha: hash(5) })).status, 400);
          const ref = "lukas/vorschlag-" + id;
          branches.set(ref, hash(9));
          assert.equal((await post(id, "check")).status, 409);
          assert.equal((await state(id)).status, "uncertain");
          branches.set(ref, hash(5));
          const ok = await post(id, "check");
          assert.equal(ok.status, 200);
          const accepted = await ok.json();
          assert.equal(accepted.status, "accepted");
          assert.equal(accepted.branchName, ref);
          assert.equal(accepted.pullRequestUrl, null);
          assert.deepEqual(writes, attempts);
          assert.equal((await post(id, "accept")).status, 409);
        },
      );
      await check(
        "an interruption before a reference request is distinguishable from a lost acknowledgement",
        async () => {
          const id = await fixture();
          await q(
            "UPDATE lukas_code_proposals SET status='applying',decided_at=now() WHERE id=$1",
            [id],
          );
          assert.equal((await post(id, "check")).status, 409);
          await q(
            "UPDATE lukas_code_proposals SET decided_at=now()-interval '1 hour' WHERE id=$1",
            [id],
          );
          assert.equal((await post(id, "check")).status, 200);
          assert.equal((await state(id)).status, "pending");
          assert.deepEqual(writes, []);
        },
      );
      await check(
        "operator decisions cannot silently switch the displayed target",
        async () => {
          const id = await fixture();
          assert.equal(
            (await post(id, "accept", { targetBranch: "other" })).status,
            409,
          );
          assert.equal((await state(id)).status, "pending");
          assert.deepEqual([...reads, ...writes], []);
        },
      );
      await check(
        "the acceptance record and PR link persist together, or a read-only check recovers them",
        async () => {
          const id = await fixture();
          await q(`CREATE FUNCTION block_approval() RETURNS trigger LANGUAGE plpgsql AS $block$
          BEGIN IF NEW.status='accepted' THEN RAISE EXCEPTION 'synthetic'; END IF; RETURN NEW; END; $block$`);
          await q(
            "CREATE TRIGGER pause_write BEFORE UPDATE ON lukas_code_proposals FOR EACH ROW EXECUTE FUNCTION block_approval()",
          );
          try {
            const pending = await post(id, "accept");
            assert.equal(pending.ok, false);
            assert.equal((await state(id)).branch_name, null);
            assert.equal((await state(id)).pull_request_url, null);
          } finally {
            await q("DROP TRIGGER pause_write ON lukas_code_proposals");
          }
          assert.equal((await post(id, "accept")).status, 409);
          await q(
            "UPDATE lukas_code_proposals SET decided_at=now()-interval '1 hour' WHERE id=$1",
            [id],
          );
          const ok = await post(id, "check");
          assert.equal(ok.status, 200);
          assert.equal(
            (await ok.json()).pullRequestUrl,
            "https://github.com/example/project/pull/42",
          );
          assert.deepEqual(writes, [
            "/git/trees",
            "/git/commits",
            "/git/refs",
            "/pulls",
          ]);
        },
      );
    } finally {
      globalThis.fetch = http;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Proposal decision regression");
}
