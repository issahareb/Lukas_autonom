// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "skill_lesen": {
      const { readSkill } = await import("./skills");
      return await readSkill(input.name);
    }
    case "skill_entwerfen": {
      const { draftSkill } = await import("./skills");
      try { return await draftSkill(input as { name: unknown; beschreibung: unknown; anleitung: unknown }); }
      catch (err) { return err instanceof RangeError ? localizedCopy.runToolImplementationNotCreated(`${err.message}`) : Promise.reject(err); }
    }
    case "skill_importieren": {
      const { importSkill } = await import("./skill-learning");
      try { return await importSkill(input as { url?: unknown; text?: unknown }); }
      catch (err) { return err instanceof RangeError ? localizedCopy.runToolImplementationNotImported(`${err.message}`) : Promise.reject(err); }
    }
    default: throw Error("Unregistered module action");
  }
}
