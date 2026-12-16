// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Wer Lukas betreibt — und wie er in den Prompts heisst.
 *
 * Im Code steht kein Name. Prompts schreiben {{BETREIBER}} (Nominativ und
 * alle Faelle, die ein Eigenname im Deutschen ohne Endung hat),
 * {{BETREIBERS}} (Genitiv) und {{BETREIBER_GROSS}} (Grossschreibung in
 * Ueberschriften). mitBetreiber() setzt den Namen aus dem Profil ein, das der
 * Einrichtungsassistent anlegt (Tabelle lukas_profil).
 *
 * Reihenfolge: Profil -> LUKAS_OWNER_NAME -> neutral "Betreiber". Der Name
 * wird im Arbeitsspeicher gehalten, weil Prompts synchron gebaut werden; er
 * wird beim Start, nach jeder Aenderung und alle 60 Sekunden nachgeladen
 * (profil.ts; mehrere Instanzen sehen eine Aenderung spaetestens nach einer
 * Minute). Diese Datei selbst braucht keine Datenbank: der Modellclient
 * bindet sie ein, auch in Pruefungen ohne Postgres.
 *
 * Der Urheber ist etwas anderes: er steht fest in lukas-core/urheber.ts und
 * ist von keinem Profil abhaengig.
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

/** Der Vorname reicht in Prompts ("Anna", nicht "Anna Beispiel"). */
function rufname(name: string): string {
  return name.split(" ")[0] || name;
}

export function profilJetzt(): ProfilStand | null {
  return stand;
}

/** Fuer Tests und nach einem Schreibvorgang. */
export function setzeProfilStand(p: ProfilStand | null): void {
  stand = p;
}

/** Voller Name, wie im Profil eingetragen (fuer Anzeige und Urheber-Abgleich). */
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

/** Deutscher Genitiv: "Annas", aber "Hans'" bei s/ß/x/z am Ende. */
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
