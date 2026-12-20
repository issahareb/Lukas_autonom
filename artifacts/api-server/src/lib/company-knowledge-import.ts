// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libCompanyKnowledgeImportMessages as localizedCopy } from "../locales/de";
/*
 * Read in company knowledge afterwards: from pasted text, a file (text, markdown, JSON — the browser
 * reads it and sends the content) or a website. Like the memory import, the content is DATA: the
 * model only divides it into entries (title, content, area), it does nothing.
 */
import { callLukasModel } from "./ai/model-client";
import { directRoute } from "./ai/model-router";
import { fetchUrl } from "./web-reader";
import { BEREICHE as AREAS, EINTRAG_GRENZE as ENTRY_LIMIT, type Bereich as Area } from "./profile-status";
import { logger } from "./logger";

type KnowledgeProposal = { titel: string; inhalt: string; bereich: Area };

const MAX_TEXT = 200_000;
const MAX_ENTRIES = 60;

function clean(e: Partial<KnowledgeProposal>): KnowledgeProposal | null {
  const title = String(e.titel ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const contentValue = String(e.inhalt ?? "").replace(/\r\n/g, "\n").trim().slice(0, ENTRY_LIMIT);
  if (!title || contentValue.length < 3) return null;
  const area = AREAS.includes(e.bereich as Area) ? (e.bereich as Area) : "sonstiges";
  return { titel: title, inhalt: contentValue, bereich: area };
}

/** Without model: Share Markdown headlines, otherwise a single entry. */
function structureSimple(text: string, title = "Importiertes Wissen"): KnowledgeProposal[] {
  const parts = text.split(/\n(?=#{1,3}\s)/);
  const list = parts.length > 1
    ? parts.map((t) => {
        const [header, ...rest] = t.split("\n");
        return clean({ titel: header.replace(/^#+\s*/, ""), inhalt: rest.join("\n") });
      })
    : [clean({ titel: title, inhalt: text })];
  return list.filter((e): e is KnowledgeProposal => !!e).slice(0, MAX_ENTRIES);
}

const INSTRUCTION = localizedCopy.instructionDivideMaterialAboutCompanySelf(`${MAX_ENTRIES}`);

async function structureCompanyKnowledge(text: string, title?: string): Promise<{ vorschlaege: KnowledgeProposal[]; methode: "modell" | "abschnitte" }> {
  const raw = String(text ?? "").slice(0, MAX_TEXT).trim();
  if (!raw) throw new Error(localizedCopy.structureCompanyKnowledgeNoContentFound);
  try {
    const r = await callLukasModel({
      quelle: "sonstige",
      route: directRoute("fast"),
      maxTokens: 8000,
      messages: [
        { role: "system", content: INSTRUCTION },
        { role: "user", content: `<material>\n${raw.replace(/<\/?material/gi, "")}\n</material>` },
      ],
    });
    const json = r.content.slice(r.content.indexOf("{"), r.content.lastIndexOf("}") + 1);
    const data = JSON.parse(json) as { eintraege?: Array<Partial<KnowledgeProposal>> };
    const proposals = (data.eintraege ?? []).map(clean).filter((e): e is KnowledgeProposal => !!e).slice(0, MAX_ENTRIES);
    if (proposals.length) return { vorschlaege: proposals, methode: "modell" };
  } catch (err) {
    logger.warn({ err }, "Company knowledge import: structure failed by the model");
  }
  return { vorschlaege: structureSimple(raw, title), methode: "abschnitte" };
}

/** Get a website as text — via secure retrieval (no internal goals). */
async function readPageForKnowledge(url: string): Promise<string> {
  let u: URL;
  const raw = url.trim();
  // Another scheme (ftp://, file://, javascript:) is rejected, not with https:// before "fixed".
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw) && !/^[^:/]+:\d+(\/|$)/.test(raw)) {
    throw new Error(localizedCopy.readPageForOnlyHttpHttpsAddresses);
  }
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Error(localizedCopy.readPageForNotValidAddress);
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error(localizedCopy.readPageForOnlyHttpHttpsAddresses);
  return fetchUrl(u.toString());
}

// Preserve the existing module API for consumers.
export type { KnowledgeProposal as WissensVorschlag };
export { structureSimple as gliedereEinfach };
export { structureCompanyKnowledge as gliedereFirmenwissen };
export { readPageForKnowledge as leseSeiteFuerWissen };
