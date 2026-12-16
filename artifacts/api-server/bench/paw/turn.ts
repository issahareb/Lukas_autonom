// One closed PawBench task per process, on a fresh benchmark-only database.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runLukasTurn } from "../../src/lib/lukas-brain";
import { fileBroker, tools } from "./workspace";
import { pool } from "@workspace/db";

const workspace = process.argv[2];
const prompt = await readFile(join(workspace, "prompt.txt"), "utf8");
const models: string[] = [];
const root = join(workspace, "files");
await mkdir(root, { recursive: true, mode: 0o700 });
const broker = fileBroker(root);
const steps: { tool: string; input: Record<string, unknown>; result: string }[] = [];
const start = Date.now();
try {
  const answer = await runLukasTurn({
    userText: prompt,
    history: [{ role: "user", content: prompt }],
    profil: "general",
    signal: AbortSignal.timeout(Number(process.env.PAW_TIMEOUT_MS ?? 290000)),
    systemPromptOverride: "You are L.U.K.A.S. Today is " + new Date().toISOString().slice(0, 10) +
      ". Use workspace tools for files. Only claim confirmed actions. Return a concise final answer.",
    tools,
    onModelUsed: model => models.push(model),
    scopedExecutor: async (tool, input) => {
      const result = await broker.execute(tool, input);
      steps.push({ tool, input, result });
      return result;
    },
  });
  await writeFile(join(workspace, "trace.json"), JSON.stringify({ answer, files: [...broker.files], steps, models, ms: Date.now() - start }), { mode: 0o600, flag: "wx" });
} finally {
  await pool.end();
}
