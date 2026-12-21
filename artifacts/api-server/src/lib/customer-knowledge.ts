// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {
  oeffentlichesWissen as render,
  BEREICHE as areas,
  type Bereich as Area,
} from "./profile-status";
import {
  cleanKnowledge,
  privateKnowledgeAllowed,
} from "@workspace/lukas-core/agent/knowledge-privacy";

type Row = {
  titel: string;
  inhalt: string;
  bereich: Area;
  oeffentlich: boolean;
};

/** Resolve sharing on the database serving this installation. A peer can
 * still hold old profile data after a revocation. Never fall back to it. */
export async function customerKnowledge(
  channel: "web" | "whatsapp" | "telefon",
  language: "de" | "en" = "de",
) {
  if (!process.env.DATABASE_URL || !privateKnowledgeAllowed()) return "";
  try {
    const { pool } = await import("@workspace/db");
    const visible = areas.filter(
      (a) => a !== "telefon" || channel === "telefon",
    );
    // Ordered like the legacy renderer. The prefix is capped at 16k chars.
    // Avoid reading private content or transferring unrelated phone notes.
    const query = {
      text: `SELECT titel,inhalt,bereich,oeffentlich FROM lukas_firmenwissen
        WHERE oeffentlich IS TRUE AND bereich=ANY($1::text[])
        ORDER BY array_position($1::text[],bereich),reihenfolge,id LIMIT 3000`,
      values: [visible],
      query_timeout: 3000,
    };
    const { rows } = await pool.query<Row>(query);
    return cleanKnowledge(render(channel, rows, language));
  } catch {
    return "";
  }
}
