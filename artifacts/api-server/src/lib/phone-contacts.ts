// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db, telefonNummern as phoneNumbers } from "@workspace/db";
import { asc, ilike, or, sql } from "drizzle-orm";
import { telefonNummer as phoneNumber } from "./phone-number";

/** Escape LIKE wildcards: a contact name is data, never a search expression. */
const like = (s: string) => s.replace(/[\\%_]/g, "\\$&");
async function findPhoneContacts(search: string) {
  const q = search.trim().replace(/\s+/g, " ");
  if (q.length > 80) return [];
  const number = phoneNumber(q) || q.replace(/^\+/, "");
  const name = sql<string>`regexp_replace(btrim(${phoneNumbers.name}), '\\s+', ' ', 'g')`;
  if (q) {
    const exact = await db.select().from(phoneNumbers).where(ilike(name, like(q))).orderBy(asc(phoneNumbers.id)).limit(26);
    if (exact.length) return exact;
  }
  return db.select().from(phoneNumbers).where(q ? or(ilike(name, `%${like(q)}%`), ilike(phoneNumbers.nummer, `%${like(number)}%`)) : undefined)
    .orderBy(asc(phoneNumbers.name), asc(phoneNumbers.id)).limit(26);
}

async function phoneContacts(search = ""): Promise<string> {
  const rows = await findPhoneContacts(search);
  return JSON.stringify({ kontakte: rows.slice(0, 25).map(r => ({ id: r.id, name: r.name, nummer: "+" + r.nummer,
    darfAngerufenWerden: r.darfAngerufenWerden, gesperrt: r.stufe === "gesperrt", aufnahmeZustimmung: r.aufnahmeZustimmung })),
    weitereTreffer: rows.length > 25,
    hinweis: "Bei mehreren Treffern nach dem vollständigen Namen oder der Nummer fragen. Keine Nummer raten. Zustimmung zur Aufzeichnung ist getrennt von der Anruffreigabe." });
}

// Preserve the existing module API for consumers.
export { findPhoneContacts as findeTelefonKontakte };
export { phoneContacts as telefonKontakte };
