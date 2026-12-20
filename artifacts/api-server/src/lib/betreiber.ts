// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Who runs Lukas — and what his name is in the prompts. Write prompts {{BETREIBER}} (nominative and
 * all cases that have a proper name in German without ending), {{BETREIBERS}} (Genitive) and
 * {{BETRAEIBER_GROSS}} (large letter in headings). with Operator() inserts the name from the profile
 * created by the institution assistant (table lukas_profil). Order: Profile -> LUKAS_OWNER_NAME ->
 * neutral "Operator". The name is kept in memory because prompts are built in sync; it is reloaded
 * at start, after each change, and every 60 seconds (profil.ts; multiple instances see a change at
 * least after one minute). This file itself does not need a database: the model client integrates
 * it, even in checks without Postgres. The author is something else: it is permanently in
 * lukas-core/urheber.ts and does not depend on any profile.
 */
import { istUrheber } from "../../../../lib/lukas-core/src/urheber";

export type ProfilStand = {
  name: string | null;
  art: "selbststaendig" | "privat" | null;
  firma: string | null;
  branche: string | null;
  website: string | null;
  ort: string | null;
  kontaktEmail: string | null;
  telefonOeffentlich: string | null;
  ueber: string | null;
  eingerichtet: boolean;
};

const NEUTRAL = "Betreiber";
const NAME_MUSTER = /^\p{L}[\p{L} .'-]{0,60}$/u;

let stand: ProfilStand | null = null;

function gueltigerName(name: string | null | undefined): string | null {
  const n = name?.trim().replace(/\s+/g, " ");
  return n && NAME_MUSTER.test(n) ? n : null;
}

/** The first name is sufficient in prompts ("Anna", not "Anna example"). */
function rufname(name: string): string {
  return name.split(" ")[0] || name;
}

export function profilJetzt(): ProfilStand | null {
  return stand;
}

/** For tests and after a writing process. */
export function setzeProfilStand(p: ProfilStand | null): void {
  stand = p;
}

/** Full name, as entered in the profile (for display and author matching). */
export function betreiberVollname(): string | null {
  return gueltigerName(stand?.name) ?? gueltigerName(process.env.LUKAS_OWNER_NAME);
}

export function betreiberName(): string {
  const voll = betreiberVollname();
  return voll ? rufname(voll) : NEUTRAL;
}

export function betreiberIstUrheber(): boolean {
  return istUrheber(betreiberVollname());
}

/** German genitive: "Annas", but "Hans'" at s/ß/x/z at the end. */
function genitiv(name: string): string {
  return /[sßxz]$/i.test(name) ? `${name}'` : `${name}s`;
}

export function mitBetreiber(text: string): string {
  if (!text.includes("{{BETREIBER")) return text;
  const name = betreiberName();
  return text
    .replace(/\{\{BETREIBER_GROSS\}\}/g, name.toUpperCase())
    .replace(/\{\{BETREIBERS\}\}/g, genitiv(name))
    .replace(/\{\{BETREIBER\}\}/g, name);
}
