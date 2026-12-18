// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Run through the candidate HTTP stack on loopback. No customer accounts,
// connector credentials, documents or public schema in the fixture.
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
export async function preflight(q, models) {
  const rev = process.env.RAILWAY_DEPLOYMENT_ID;
  if (!rev || process.env.ENTERPRISE_QA_CHILD === "true") return;
  // Keep the offline record distinct from historic live release approvals.
  const revision = "offline-v1:" + rev;
  if (
    (await q("SELECT 1 FROM enterprise_releases WHERE revision=$1", [revision]))
      .rowCount
  )
    return;
  const ns = "qa_release_" + randomBytes(10).toString("hex");
  const owner = randomBytes(32).toString("hex");
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set("options", "-c search_path=" + ns);
  await q("CREATE SCHEMA " + ns);
  let child;
  try {
    const env = {
      PATH: process.env.PATH,
      DATABASE_URL: url.href,
      PORT: "18429",
      ENTERPRISE_BIND_HOST: "127.0.0.1",
      ENTERPRISE_ISOLATED_DB: "true",
      ENTERPRISE_BOOTSTRAP_TOKEN: owner,
      ENTERPRISE_QA_CHILD: "true",
      ENTERPRISE_QA_SCHEMA: ns,
      ENTERPRISE_ALLOWED_MODELS: models.join(","),
      // Fixed endpoint and dummy key, even when the parent has live credentials.
      AI_INTEGRATIONS_OPENAI_API_KEY: "fixture",
      AI_INTEGRATIONS_OPENAI_BASE_URL: "http://127.0.0.1:1/v1",
    };
    child = fork(new URL("./server.mjs", import.meta.url), [], {
      env,
      execArgv: ["--import", new URL("./startup-fixture.mjs", import.meta.url).href],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const api = async (path, p) => {
      const res = await fetch("http://127.0.0.1:18429/api/" + path, {
        method: p ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + owner,
          "content-type": "application/json",
        },
        body: JSON.stringify(p),
        signal: AbortSignal.timeout(85000),
      });
      if (!res.ok) throw Error("Candidate " + path + " HTTP " + res.status);
      return res.json();
    };
    for (let i = 0; i < 80; i++) {
      if (child.exitCode !== null) throw Error("Candidate failed to start");
      if (
        await api("state").then(
          () => true,
          () => false,
        )
      )
        break;
      await wait(125);
    }
    const health = await fetch("http://127.0.0.1:18429/health", {
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    assert(health.ok && (await health.json()).ok, "Candidate DB unavailable");
    const state = await api("state");
    assert(
      state.user.role === "owner" && !state.docs.length && !state.runs.length,
    );
    const [luna, terra, sol] = ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol"];
    const check = (r, m, re) => {
      if (r.model !== m || !re.test(r.answer))
        throw Error("Candidate answer check failed for " + m);
      console.log("Enterprise offline route PASS", m);
    };
    await api("flows", {
      action: "save",
      name: "QA",
      members: ["writer", "analyst"],
    });
    await api("model", { agent: "writer", model: "openai:" + luna });
    await api("model", { agent: "analyst", model: "openai:" + terra });
    const code = String(10000 + Math.floor(Math.random() * 80000));
    await api("docs", {
      title: "Polarlicht",
      source: "synthetic",
      content: "Die fiktive Bestellnummer ist " + code + ".",
      roles: [],
    });
    let flow = await api("flows", {
      action: "run",
      name: "QA",
      query:
        "Welche fünfstellige Bestellnummer steht im Dokument Polarlicht? Erster Agent: Verwende unbedingt search_knowledge mit der Suche Polarlicht. Zweiter Agent: Übernimm die Nummer aus der ersten Antwort. Beide nennen die Nummer.",
    });
    for (let i = 0; i < 360 && ["pending", "busy"].includes(flow.state); i++) {
      await wait(250);
      flow = await api("flows", { action: "status", id: flow.id });
    }
    assert.equal(flow.state, "approved");
    assert.equal(flow.reviewer, "openai:" + sol);
    console.log("Enterprise offline review path PASS", flow.reviewer);
    assert(flow.replies?.[0]?.toolCalls > 0, "Knowledge retrieval required");
    check(flow.replies[0], luna, new RegExp(code));
    check(flow.replies[1], terra, new RegExp(code));
    console.log("Enterprise offline workflow PASS");
    const diag = await api("diagnose", {
      query:
        "Ursachen prüfen. Ist PostgreSQL laut Systemstatus verbunden? Nenne die Datenbank und den Status auf Deutsch.",
    });
    check(diag, sol, /verbunden|erreichbar|online|aktiv|verbindung besteht/i);
    console.log("Enterprise offline diagnosis PASS");
    await q(
      "INSERT INTO enterprise_releases(revision) VALUES($1) ON CONFLICT DO NOTHING",
      [revision],
    );
  } finally {
    if (child && child.exitCode === null && !child.signalCode) {
      const done = once(child, "exit");
      child.kill("SIGKILL");
      await done;
    }
    await q("DROP SCHEMA " + ns + " CASCADE");
  }
}
