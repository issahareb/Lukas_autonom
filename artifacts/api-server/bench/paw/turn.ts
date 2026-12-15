// One closed PawBench task per process, on a fresh benchmark-only database.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runLukasTurn } from "../../src/lib/lukas-brain";
import { pool } from "@workspace/db";

const workspace = process.argv[2];
const prompt = await readFile(join(workspace, "prompt.txt"), "utf8");
const models: string[] = [];
const files: string[] = [];
const start = Date.now();
try {
  const answer = await runLukasTurn({
    userText: prompt,
    history: [{ role: "user", content: prompt }],
    profil: "general",
    signal: AbortSignal.timeout(290000),
    systemPromptOverride: "You are L.U.K.A.S. Today is " + new Date().toISOString().slice(0, 10) +
      ". Use write_file to save requested files in your workspace. You can use a plain filename or output/filename. Only claim confirmed actions. Return a concise final answer.",
    tools: [{ type: "function", function: { name: "write_file", description: "Save a UTF-8 text file.",
      parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } },
        required: ["path", "content"], additionalProperties: false } } }],
    onModelUsed: model => models.push(model),
    scopedExecutor: async (name, args) => {
      const { path, content } = args;
      if (name !== "write_file" || typeof path !== "string" || typeof content !== "string" ||
          !/^(?:output\/)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,90}$/.test(path) ||
          ["prompt.txt", "trace.json", "output"].includes(path) || content.length > 65536)
        return "Error: unsupported tool or invalid file";
      await mkdir(join(workspace, "output"), { recursive: true });
      await writeFile(join(workspace, path), content, { mode: 0o600 });
      files.push(path);
      return "File saved: " + path;
    },
  });
  await writeFile(join(workspace, "trace.json"), JSON.stringify({ answer, files, models, ms: Date.now() - start }));
} finally {
  await pool.end();
}
