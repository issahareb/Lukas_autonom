// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { calendarContext } from "@workspace/lukas-core/agent/calendar-context";
// One closed PawBench task per process, on a fresh benchmark-only database.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runLukasTurn } from "../../src/lib/lukas-brain";
import { istMisserfolg } from "../../src/lib/werkzeug-ergebnis";
import { fileBroker, workspaceTools } from "./workspace";
import { pool } from "@workspace/db";

const workspace = process.argv[2];
const prompt = await readFile(join(workspace, "prompt.txt"), "utf8");
const models: string[] = [];
const root = join(workspace, "files");
await mkdir(root, { recursive: true, mode: 0o700 });
const broker = fileBroker(root);
const rounds: unknown[] = [];
const start = Date.now();
try {
  const answer = await runLukasTurn({
    userText: prompt,
    history: [{ role: "user", content: prompt }],
    profil: "general",
    signal: AbortSignal.timeout(Number(process.env.PAW_TIMEOUT_MS ?? 290000)),
    systemPromptOverride: "You are L.U.K.A.S. Today is " + new Date().toISOString().slice(0, 10) +
      ". Use workspace tools for files. Only claim confirmed actions. Return a concise final answer.",
    systemPromptExtra: calendarContext(prompt),
    tools: workspaceTools(prompt),
    onModelUsed: model => models.push(model),
    scopedExecutor: broker.execute,
    onScopedRound: ({ content, toolCalls, finishReason, usage }, outputs) => {
      rounds.push({
        content, finishReason, usage,
        calls: toolCalls.map((call, index) => {
          const output = outputs[index];
          return { ...call, output, failed: output === undefined || istMisserfolg(output) };
        }),
      });
    },
  });
  await writeFile(join(workspace, "trace.json"), JSON.stringify({ answer, files: [...broker.files], rounds, models, ms: Date.now() - start }), { mode: 0o600, flag: "wx" });
} finally {
  await pool.end();
}
