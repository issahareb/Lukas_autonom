// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Who runs Lukas — and what his name is in the prompts. Write prompts {{BETREIBER}} (nominative and
 * all cases that have a proper name in German without ending), {{BETREIBERS}} (Genitive) and
 * {{BETRAEIBER_GROSS}} (large letter in headings). with Operator() inserts the name from the profile
 * created by the institution assistant (table lukas_profil). Order: Profile -> LUKAS_OWNER_NAME ->
 * neutral "Operator". The name is kept in memory because prompts are built in sync; it is reloaded
 * at start, after each change, and every 60 seconds (profile.ts; multiple instances see a change at
 * least after one minute). This file itself does not need a database: the model client integrates
 * it, even in checks without Postgres. The author is something else: it is permanently in
 * lukas-core/author.ts and does not depend on any profile.
 */
import { isAuthor } from "../../../../lib/lukas-core/src/author";

export type ProfileState = {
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

let cachedProfile: ProfileState | null = null;

function validName(name: string | null | undefined): string | null {
  const n = name?.trim().replace(/\s+/g, " ");
  return n && NAME_MUSTER.test(n) ? n : null;
}

/** The first name is sufficient in prompts ("Anna", not "Anna example"). */
function preferredName(name: string): string {
  return name.split(" ")[0] || name;
}

export function profileNow(): ProfileState | null {
  return process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" ? null : cachedProfile;
}

/** For tests and after a writing process. */
export function setProfileState(p: ProfileState | null): void {
  cachedProfile = p;
}

/** Full name, as entered in the profile (for display and author matching). */
export function operatorFullName(): string | null {
  if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") return null;
  return validName(cachedProfile?.name) ?? validName(process.env.LUKAS_OWNER_NAME);
}

export function operatorName(): string {
  const full = operatorFullName();
  return full ? preferredName(full) : NEUTRAL;
}

export function operatorIsAuthor(): boolean {
  return isAuthor(operatorFullName());
}

/** German genitive: "Annas", but "Hans'" at s/ß/x/z at the end. */
function genitive(name: string): string {
  return /[sßxz]$/i.test(name) ? `${name}'` : `${name}s`;
}

export function withOperator(text: string, language: "de" | "en" = "de"): string {
  if (!text.includes("{{BETREIBER")) return text;
  const name = language === "en" && !operatorFullName() ? "the operator" : operatorName();
  return text
    .replace(/\{\{BETREIBER_GROSS\}\}/g, name.toUpperCase())
    .replace(/\{\{BETREIBERS\}\}/g, language === "en" ? name + "'s" : genitive(name))
    .replace(/\{\{BETREIBER\}\}/g, name);
}

// Preserve the existing module API for consumers.
export type { ProfileState as ProfilStand };
export { profileNow as profilJetzt };
export { setProfileState as setzeProfilStand };
export { operatorFullName as betreiberVollname };
export { operatorName as betreiberName };
export { operatorIsAuthor as betreiberIstUrheber };
export { withOperator as mitBetreiber };
