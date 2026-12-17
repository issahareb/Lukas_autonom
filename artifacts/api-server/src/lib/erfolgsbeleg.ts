// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { istMisserfolg } from "./werkzeug-ergebnis";

/*
 * ERFOLGSBELEG — "gesendet" sagt nur, wer gesendet hat.
 *
 * Das teuerste Versagen eines Assistenten ist nicht der Fehler, sondern die
 * Erfolgsmeldung ohne Tat: "Die Mail an Herrn K. ist raus", waehrend email_send
 * auf eine Freigabe wartet, nie aufgerufen wurde oder gescheitert ist. Betreiber
 * verlaesst sich darauf und merkt es Tage spaeter.
 *
 * Diese Pruefung kostet keinen Modellaufruf. Sie liest die fertige Antwort
 * Satz fuer Satz und vergleicht jede Vollzugsmeldung mit dem, was die
 * Werkzeuge in DIESEM Zug wirklich geliefert haben. Fehlt der Beleg, bekommt
 * Lukas genau EINE Korrekturrunde mit dem konkreten Befund.
 *
 * Bewusst eng: nur Taten mit Aussenwirkung, die ein eindeutiges Werkzeug
 * haben. Eine zu breite Pruefung wuerde ehrliche Saetze anhalten und Lukas
 * beibringen, vorsichtshalber nichts mehr zu sagen.
 */

export type WerkzeugAusgang = { name: string; ergebnis: string };

const BEHAUPTUNGEN: { was: string; muster: RegExp; werkzeuge: string[] }[] = [
  {
    was: "eine E-Mail sei versendet",
    muster: /\b(e-?mail|mail|antwort an)\b.{0,60}\b(gesendet|versendet|verschickt|abgeschickt|rausgegangen|ist raus)\b|\b(gesendet|versendet|verschickt|abgeschickt)\b.{0,40}\b(e-?mail|mail)\b/i,
    werkzeuge: ["email_send"],
  },
  {
    // Transport acceptance is not a delivery receipt.
    was: "eine Nachricht sei zugestellt",
    muster: /\b(e-?mail|mail|sms)\b.{0,60}\bzugestellt\b/i,
    werkzeuge: [],
  },
  {
    was: "eine SMS sei versendet",
    muster: /\bsms\b.{0,60}\b(gesendet|versendet|verschickt|abgeschickt|ist raus)\b/i,
    werkzeuge: ["send_sms"],
  },
  {
    was: "ein Anruf sei erfolgt",
    muster: /\b(habe|hab|ich)\b.{0,40}\bangerufen\b|\banruf\b.{0,30}\b(gestartet|laeuft|läuft|ist raus|aufgebaut)\b/i,
    werkzeuge: ["ruf_an"],
  },
  {
    was: "ein Rückruf sei eingeplant",
    muster: /\br(ü|ue)ckruf\b.{0,40}\b(eingeplant|geplant|eingetragen|angelegt)\b/i,
    werkzeuge: ["plane_rueckruf"],
  },
];

/*
 * Saetze, die eine Tat ankuendigen, verneinen oder an eine Bedingung knuepfen,
 * sind keine Vollzugsmeldung: "sobald du freigibst, wird sie verschickt",
 * "die Mail ist noch nicht raus", "soll ich sie abschicken?".
 */
const KEIN_VOLLZUG = /\b(nicht|nichts|kein|keine|noch nicht|sobald|wenn|falls|wird|werden|werde|soll|sollen|kann|k(ö|oe)nnte|m(ö|oe)chtest|willst|freigabe|freigeben|freigibst|entwurf|vorbereitet|bereit)\b|\?/i;

function saetze(text: string): string[] {
  // "Herrn K." oder "Dr." beenden keinen Satz — sonst steht "ist raus" allein da.
  return text.split(/(?<!\b(?:[A-ZÄÖÜ]|Hr|Fr|Dr|Nr|bzw|ca|St|z\.B)\.)(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

function bestaetigt(a: WerkzeugAusgang): boolean {
  const text = a.ergebnis.trim();
  if (a.name === "ruf_an" || a.name === "plane_rueckruf") {
    try {
      const item = JSON.parse(text);
      if (a.name === "ruf_an") return item?.status === "started" || item?.status === "gestartet";
      return item?.status === "geplant" && Boolean(item.id);
    } catch { return false; }
  }
  if (!text || istMisserfolg(text.split(" | Betreff: ", 1)[0]!)) return false;
  if (a.name === "email_send")
    return /^E-Mail vom Mailserver akzeptiert\. An: .+ \| Betreff: .* \| Message-ID: .+/s.test(text)
      || /^E-Mail an [^\s]+ gesendet \(Message-ID [^)]+\)\.?$/.test(text);
  if (a.name === "send_sms") return /^SMS an \+?[0-9]+ ist raus \(/.test(text);
  return false;
}

function belegt(werkzeuge: string[], ausgaenge: WerkzeugAusgang[]): boolean {
  return ausgaenge.some(a => werkzeuge.includes(a.name) && bestaetigt(a));
}

/** Run after rendering as well. A wording change must not invent a delivery. */
export function pruefeEndantwort(text: string, ausgaenge: WerkzeugAusgang[], draft = ""): string {
  const missing = unbelegteErfolge(text, ausgaenge);
  if (!missing.length) return text;
  if (draft.trim() && !unbelegteErfolge(draft, ausgaenge).length) return draft;
  return "Mir fehlt der Nachweis, dass " + missing.map(claim => claim.replace(" sei ", " ") + " wurde").join(" und ") +
    ". Bitte prüfe den Status vor einer Wiederholung.";
}

/** Welche Vollzugsmeldungen der Antwort kein erfolgreiches Werkzeug in diesem Zug haben. */
export function unbelegteErfolge(antwort: string, ausgaenge: WerkzeugAusgang[]): string[] {
  const offen = new Set<string>();
  for (const satz of saetze(antwort)) {
    if (KEIN_VOLLZUG.test(satz)) continue;
    for (const b of BEHAUPTUNGEN) {
      if (b.muster.test(satz) && !belegt(b.werkzeuge, ausgaenge)) offen.add(b.was);
    }
  }
  return [...offen];
}

export function korrekturHinweis(offen: string[]): string {
  return (
    `PRÜFUNG VOR DEM ABSENDEN: Deine Antwort sagt, ${offen.join(" und ")}. ` +
    `In diesem Zug hat aber kein Werkzeug das erfolgreich erledigt (nicht aufgerufen, gescheitert oder wartet auf Freigabe). ` +
    `Korrigiere die Antwort. Beschreibe, was offen oder unklar ist. Bei ungewissem Ausgang nicht erneut ausführen.`
  );
}

/*
 * DIE ENDANTWORT ist der Text der letzten Runde — nicht die Summe aller
 * Zwischenstaende. Zwischen Werkzeugrunden schreibt das Modell oft "Ich schau
 * kurz nach ..." oder einen vorlaeufigen Befund, den die letzte Runde dann
 * ersetzt. Aneinandergehaengt stand im Chat beides, mitunter widerspruechlich.
 *
 * Ist die letzte Runde aber nur ein Einzeiler ("Erledigt."), stecken die
 * Inhalte in den Runden davor — dann bleibt es beim ganzen Entwurf.
 */
export function waehleEndantwort(stuecke: string[], letzteRunde: string): string {
  const letzte = letzteRunde.trim();
  if (letzte.length >= 120) return letzte;
  return stuecke.join("").trim();
}
