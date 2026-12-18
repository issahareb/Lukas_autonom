// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Manual verification uses no customer documents, identities or chat history.
// Probe each explicitly requested model at most once per check identifier.
import pg from "pg";
import { enterpriseTurn } from "./dist/enterprise-runtime.mjs";
if (process.argv.length !== 3 || process.argv[2] !== "--allow-paid")
  throw Error("Manual model checks require --allow-paid");
const marker = process.env.ENTERPRISE_MODEL_CHECK?.trim();
if (!marker) throw Error("Set ENTERPRISE_MODEL_CHECK for this manual check");
if (marker) {
  if (
    process.env.ENTERPRISE_ISOLATED_DB !== "true" ||
    !process.env.DATABASE_URL
  )
    throw Error("Dedicated DB required");
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(
      "CREATE TABLE IF NOT EXISTS enterprise_model_checks(marker text, model text, ok boolean, checked_at timestamptz DEFAULT now(), PRIMARY KEY(marker,model))",
    );
    const models = [
      ...new Set(
        [
          process.env.ENTERPRISE_ALLOWED_MODELS,
          process.env.ENTERPRISE_ADDITIONAL_MODELS,
        ]
          .filter(Boolean)
          .join(",")
          .split(","),
      ),
    ].slice(0, 12);
    await Promise.all(
      models.map(async (model) => {
        if (
          !/^openai:gpt-(?:4[.]1(?:-mini|-nano)?|6-luna|6[.]1-terra|6[.]2-sol)$/.test(
            model,
          )
        )
          return;
        const claim = await db.query(
          "INSERT INTO enterprise_model_checks(marker,model,ok) VALUES($1,$2,false) ON CONFLICT DO NOTHING",
          [marker, model],
        );
        if (!claim.rowCount) return;
        let ok = false;
        try {
          const r = await Promise.race([
            enterpriseTurn({
              agent: "writer",
              instructions:
                "Kurzer Verbindungstest, kein Werkzeug erforderlich.",
              query: model.endsWith("-sol")
                ? "Vergleiche 7 und 9. Antworte nur mit der größeren Zahl."
                : model.endsWith("-terra")
                  ? "Fasse den Text kurz zusammen: Test erfolgreich."
                  : "Antworte nur mit OK.",
              user: "model-check",
              model,
              allowedModels: models,
              tool: "search_knowledge",
              context: "{}",
              execute: async () => "[]",
            }),
            new Promise((_, reject) => setTimeout(reject, 35000).unref()),
          ]);
          ok =
            r.provider + ":" + r.model === model && r.answer.trim().length > 0;
        } catch {}
        await db.query(
          "UPDATE enterprise_model_checks SET ok=$3,checked_at=now() WHERE marker=$1 AND model=$2",
          [marker, model, ok],
        );
        console.log("Enterprise model check", model, ok ? "PASS" : "FAIL");
      }),
    );
  } finally {
    await db.end();
  }
  process.exit(0);
}
