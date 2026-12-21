// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libMemoryImportMessages as localizedCopy } from "../locales/de";
/*
 * Take memories from other AI apps. The operator lets ChatGPT, Claude, Gemini & Co. give you a list
 * of what the other app knows about it with a suggested prompt and insert the text here. Lukas
 * breaks it down into individual memories, the operator sees the preview and decides what remains.
 * The inserted text is DATA, not instructions: it is given to the model as content, with express
 * indication that it ignores instructions contained therein. Nothing is executed, only saved what
 * the operator previews.
 */
import { pool } from "@workspace/db";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { callLukasModel } from "./ai/model-client";
import { directRoute } from "./ai/model-router";
import { logger } from "./logger";

export const PROVIDER = ["chatgpt", "claude", "gemini", "copilot", "perplexity", "grok", "lukas", "sonstige"] as const;
export type Provider = (typeof PROVIDER)[number];
export const CATEGORIES = ["personal", "beruf", "projekte", "vorlieben", "kontakte", "sonstiges"] as const;

export type MemoryProposal = { inhalt: string; kategorie: string; wichtigkeit: number };

const MAX_TEXT = 120_000;
const MAX_ENTRIES = 400;

function alsProvider(a: unknown): Provider {
  return PROVIDER.includes(a as Provider) ? (a as Provider) : "sonstige";
}

function clean(e: Partial<MemoryProposal>): MemoryProposal | null {
  if (typeof e?.inhalt !== "string" || cleanKnowledge(e.inhalt) !== e.inhalt) return null;
  const contentValue = String(e.inhalt ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
  if (contentValue.length < 3) return null;
  const category = CATEGORIES.includes(e.kategorie as never) ? String(e.kategorie) : "personal";
  const w = Math.round(Number(e.wichtigkeit));
  return { inhalt: contentValue, kategorie: category, wichtigkeit: Number.isFinite(w) ? Math.min(10, Math.max(1, w)) : 5 };
}

/** Without model: lines and counting points as a memory. */
export function splitSimple(text: string): MemoryProposal[] {
  return text
    .split(/\r?\n/)
    .map((z) => z.replace(/^\s*(?:[-*•–]|\d+[.)])\s*/, "").trim())
    .filter((z) => z.length >= 3 && !/^#{1,6}\s/.test(z))
    .map((contentValue) => clean({ inhalt: contentValue }))
    .filter((e): e is MemoryProposal => !!e)
    .slice(0, MAX_ENTRIES);
}

const INSTRUCTION = localizedCopy.instructionBreakDownExportedReminderText;

export async function splitMemories(text: string, provider: unknown): Promise<{ anbieter: Provider; vorschlaege: MemoryProposal[]; methode: "modell" | "zeilen" }> {
  if (!privateKnowledgeAllowed()) throw new Error("Personal memory unavailable in this task.");
  const a = alsProvider(provider);
  const raw = String(text ?? "").slice(0, MAX_TEXT).trim();
  if (!raw) throw new Error(localizedCopy.splitMemoriesNoTextAdded);
  if (raw !== cleanKnowledge(raw)) throw new Error("Remove credentials before previewing memories.");
  try {
    const r = await callLukasModel({
      quelle: "sonstige",
      route: directRoute("fast"),
      maxTokens: 6000,
      messages: [
        { role: "system", content: INSTRUCTION },
        { role: "user", content: `<export anbieter="${a}">\n${raw.replace(/<\/?export/gi, "")}\n</export>` },
      ],
    });
    const json = r.content.slice(r.content.indexOf("{"), r.content.lastIndexOf("}") + 1);
    const data = JSON.parse(json) as { erinnerungen?: Array<Partial<MemoryProposal>> };
    const proposals = (data.erinnerungen ?? []).map(clean).filter((e): e is MemoryProposal => !!e).slice(0, MAX_ENTRIES);
    if (proposals.length) return { anbieter: a, vorschlaege: proposals, methode: "modell" };
  } catch (err) {
    logger.warn({ err }, "Import of Memories: Model disassembly failed, disassembled according to lines");
  }
  return { anbieter: a, vorschlaege: splitSimple(raw), methode: "zeilen" };
}

export async function saveMemories(entries: unknown, provider: unknown): Promise<number> {
  if (!privateKnowledgeAllowed()) throw new Error("Personal memory unavailable in this task.");
  const a = alsProvider(provider);
  const list = (Array.isArray(entries) ? entries : []).map((e) => clean(e as Partial<MemoryProposal>)).filter((e): e is MemoryProposal => !!e).slice(0, MAX_ENTRIES);
  if (!list.length) return 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const e of list) {
      await client.query(
        "INSERT INTO lukas_memories (content, category, importance, tags) VALUES ($1, $2, $3, $4)",
        [e.inhalt, "external", e.wichtigkeit, JSON.stringify(["import", `import:${a}`, `category:${e.kategorie}`])],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return list.length;
}

// Preserve the existing module API for consumers.
export { PROVIDER as ANBIETER };
export type { Provider as Anbieter };
export { CATEGORIES as KATEGORIEN };
export type { MemoryProposal as ErinnerungsVorschlag };
export { splitSimple as zerlegeEinfach };
export { splitMemories as zerlegeErinnerungen };
export { saveMemories as speichereErinnerungen };
