// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "firmenwissen_lesen": {
      const { knowledgeNow, loadKnowledge } = await import("./profile");
      const id = Number(input.id);
      const allValue = ctx.lease && Number.isSafeInteger(id) && id>0 ? [await ctx.lease.readKnowledge(id)] :
        knowledgeNow().length ? knowledgeNow() : await loadKnowledge();
      const search = typeof input.suche === "string" ? input.suche.trim().toLowerCase() : "";
      if (Number.isInteger(id) && id > 0) {
        const e = allValue.find((w) => w.id === id);
        return e ? `#${e.id} [${e.bereich}${e.oeffentlich ? localizedCopy.runToolImplementationPublic : ", intern"}] ${e.titel}\n${e.inhalt}` : localizedCopy.runToolImplementationNoCompanyKnowledge(`${id}`);
      }
      const hits = search ? allValue.filter((w) => (w.titel + " " + w.inhalt).toLowerCase().includes(search)) : allValue;
      if (!hits.length) return search ? localizedCopy.runToolImplementationNoCompanyKnowledgeAbout(`${search}`) : localizedCopy.runToolImplementationNoCompanyKnowledgeHasBeen;
      return search
        ? hits.slice(0, 8).map((e) => `#${e.id} [${e.bereich}] ${e.titel}\n${e.inhalt.slice(0, 4000)}`).join("\n\n")
        : hits.map((e) => `#${e.id} [${e.bereich}${e.oeffentlich ? "" : ", intern"}] ${e.titel}`).join("\n");
    }
    case "firmenwissen_speichern": {
      const { createKnowledge, changeKnowledge } = await import("./profile");
      const dataValue = { titel: String(input.titel ?? ""), inhalt: String(input.inhalt ?? ""), bereich: String(input.bereich ?? "sonstiges"),
        oeffentlich: input.oeffentlich === true, quelle: "chat" };
      const replaced = Number(input.ersetzt);
      if (Number.isInteger(replaced) && replaced > 0) {
        const e = await changeKnowledge(replaced, dataValue);
        return e ? `Firmenwissen #${e.id} "${e.titel}" aktualisiert (${e.oeffentlich ? "öffentlich" : "intern"}).` : localizedCopy.runToolImplementationNoCompanyKnowledgeNothingChanged(`${replaced}`);
      }
      const e = await createKnowledge(dataValue);
      return localizedCopy.runToolImplementationCompanyKnowledgeStored(`${e.id}`, `${e.titel}`, `${e.bereich}`, `${e.oeffentlich ? localizedCopy.publicScope : localizedCopy.internalScope}`);
    }
    default: throw Error("Unregistered module action");
  }
}
