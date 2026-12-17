// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Profil- und Firmenwissen-Stand im Arbeitsspeicher, OHNE Datenbankzugriff.
 *
 * Die Prompt-Bausteine der oeffentlichen Kanaele werden synchron gebaut und
 * landen in schlanken Buendeln (Vertrieb, Telefon, Pruefskripte). Deshalb
 * liegt hier nur der Zwischenspeicher; Laden und Schreiben macht profil.ts.
 */
import { profilJetzt } from "./betreiber";

export const BEREICHE = ["firma", "angebot", "referenzen", "telefon", "sonstiges"] as const;
export type Bereich = (typeof BEREICHE)[number];
export const QUELLEN = ["text", "datei", "url", "chat", "import"] as const;
export type Quelle = (typeof QUELLEN)[number];

export type WissensEintrag = {
  id: number;
  titel: string;
  inhalt: string;
  bereich: Bereich;
  oeffentlich: boolean;
  quelle: Quelle;
  quelleDetail: string | null;
  reihenfolge: number;
  createdAt: string;
  updatedAt: string;
};

/** Obergrenze fuer Firmenwissen im Prompt eines oeffentlichen Kanals. */
const PROMPT_GRENZE = 16_000;
export const EINTRAG_GRENZE = 40_000;

let wissen: WissensEintrag[] = [];

export function setzeWissen(liste: WissensEintrag[]): void {
  wissen = liste;
}

export function wissenJetzt(): WissensEintrag[] {
  return wissen;
}

/* ---------- Prompt-Bausteine ---------- */

const BEREICH_TITEL: Record<Bereich, string> = {
  firma: "FIRMA",
  angebot: "ANGEBOT UND PREISE",
  referenzen: "REFERENZEN (nur diese, nichts dazuerfinden)",
  telefon: "TELEFON-BRIEFINGS",
  sonstiges: "WEITERES",
};

/**
 * Freigegebenes Firmenwissen als Prompt-Abschnitt. Reihenfolge fest
 * (Bereich, Reihenfolge, id), damit der Text stabil bleibt. Telefon-Briefings
 * nur fuer den Telefonkanal.
 */
export function oeffentlichesWissen(kanal: "web" | "telefon" | "whatsapp"): string {
  const teile: string[] = [];
  let laenge = 0;
  for (const b of BEREICHE) {
    if (b === "telefon" && kanal !== "telefon") continue;
    const eintraege = wissen.filter((w) => w.oeffentlich && w.bereich === b);
    if (!eintraege.length) continue;
    const block = `${BEREICH_TITEL[b]}:\n` + eintraege.map((w) => `## ${w.titel}\n${w.inhalt}`).join("\n\n");
    if (laenge + block.length > PROMPT_GRENZE) {
      teile.push(block.slice(0, Math.max(0, PROMPT_GRENZE - laenge)) + "\n[… gekürzt]");
      break;
    }
    teile.push(block);
    laenge += block.length;
  }
  return teile.join("\n\n");
}

/** Kurzbeschreibung des Betreibers fuer den PRIVATEN Prompt (stabiler Teil). */
export function betreiberAbschnitt(): string {
  const p = profilJetzt();
  if (!p?.name) {
    return "DEIN BETREIBER: Noch nicht eingerichtet. Wer dich gerade nutzt, hat den Einrichtungsassistenten noch nicht abgeschlossen; frag bei Gelegenheit freundlich nach Name und ob er selbstständig oder privat unterwegs ist.";
  }
  const zeilen = [`DEIN BETREIBER: ${p.name}`];
  if (p.art === "selbststaendig") {
    zeilen.push(`Selbstständig${p.firma ? ` — Firma: ${p.firma}` : ""}${p.branche ? ` (${p.branche})` : ""}. Unterstütze auch geschäftlich: Kunden, Angebote, Akquise, Organisation.`);
  } else if (p.art === "privat") {
    zeilen.push("Privatperson. Unterstütze im Alltag: Organisation, Recherche, Planung, Lernen, Projekte.");
  }
  if (p.ort) zeilen.push(`Ort: ${p.ort}`);
  if (p.website) zeilen.push(`Website: ${p.website}`);
  if (p.ueber) zeilen.push(`Über die Person: ${p.ueber.slice(0, 1500)}`);
  const intern = wissen.filter((w) => w.bereich !== "telefon");
  if (intern.length) {
    zeilen.push(`Firmenwissen: ${intern.length} Einträge (${intern.slice(0, 12).map((w) => w.titel).join(", ")}${intern.length > 12 ? ", …" : ""}). Lies sie mit firmenwissen_lesen, wenn es um Firma, Angebot oder Referenzen geht.`);
  }
  return zeilen.join("\n");
}

