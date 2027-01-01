// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { db } from "@workspace/db";
import { diaryTable } from "@workspace/db";
import { setLukasStatus } from "./lukas-status";
import { recordEmotion } from "./emotion-engine";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "write_diary": {
      const [row] = await db
        .insert(diaryTable)
        .values({
          content: String(input.content),
          mood: typeof input.mood === "string" ? input.mood : "neutral",
          energy: typeof input.energy === "string" ? input.energy : "normal",
        })
        .returning();
      return `Tagebucheintrag #${row.id} geschrieben.`;
    }
    case "feel": {
      const row = await recordEmotion({
        emotion: String(input.emotion),
        valence: Number(input.valence),
        intensity: Number(input.intensity),
        cause: String(input.cause),
        source: "chat",
      });
      return localizedCopy.runToolImplementationFeelingRegisteredMoodHasBeen(`${row.emotion}`, `${row.valence >= 0 ? "+" : ""}`, `${row.valence}`);
    }
    case "set_status": {
      await setLukasStatus({
        obsession: typeof input.obsession === "string" ? input.obsession : undefined,
        note: typeof input.note === "string" ? input.note : undefined,
      });
      return "Status aktualisiert.";
    }
    case "set_expression": {
      const expression = input.expression;
      if (typeof expression !== "string" || !["neutral", "happy", "sad", "angry", "frustrated", "surprised", "curious", "sleepy", "wink"].includes(expression)) throw new Error("Unbekannter Gesichtsausdruck");
      return JSON.stringify({ ok: true, expression, surface: "lukas-web-chat" });
    }
    default: throw Error("Unregistered module action");
  }
}
