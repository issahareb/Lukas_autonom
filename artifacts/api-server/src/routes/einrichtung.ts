/*
 * Einrichtung, Profil, Firmenwissen, Erinnerungsimport, Export/Import und
 * Zuruecksetzen.
 *
 * Alles hier liegt hinter lukasAuth (privat). Grosse Bodies liest erst dieser
 * Router (siehe GROSSER_BODY in app.ts), also erst nach der Anmeldung.
 */
import express, { Router, type Request, type Response } from "express";
import { URHEBER, URHEBER_ZEILE } from "../../../../lib/lukas-core/src/urheber";
import { profilJetzt } from "../lib/betreiber";
import {
  BEREICHE, aendereWissen, ladeWissen, legeWissenAn, loescheWissen, speichereBetrieb, speichereModellWahl, speichereProfil, wissenJetzt,
  type ProfilEingabe, type WissensEingabe,
} from "../lib/profil";
import { ANBIETER, speichereErinnerungen, zerlegeErinnerungen } from "../lib/erinnerungs-import";
import { gliedereFirmenwissen, leseSeiteFuerWissen } from "../lib/firmenwissen-import";
import {
  exportUebersicht, leseExportEin, pruefeExport, schreibeExport, setzePersoenlichesZurueck, zaehlePersoenliches,
  type ImportAuswahl,
} from "../lib/sicherung";
import { logger } from "../lib/logger";
import { betriebUebersicht } from "../lib/betrieb";
import { ZugangsFehler, kiZugaengeUebersicht, openrouterAnmeldung, sucheLokal, trenneKi, verbindeKi } from "../lib/ki-zugaenge";
import { anbieterVerbunden, modellKatalog, modellPlaetze } from "../lib/modell-katalog";
import { WAHL_PLAETZE, istModellSpec, modellWahlJetzt } from "../../../../lib/lukas-core/src/modell/modellwahl";

const router = Router();
const gross = express.json({ limit: "30mb" });

function fehler(res: Response, err: unknown, status = 400) {
  const msg = err instanceof Error ? err.message : "Unbekannter Fehler";
  res.status(status).json({ error: msg.slice(0, 300) });
}

function telefonEingerichtet(): boolean {
  const anbieter = (process.env.LUKAS_TELEFON_ANBIETER ?? "twilio").trim();
  const noetig = anbieter === "telnyx"
    ? ["TELNYX_API_KEY", "TELNYX_NUMMER", "TELNYX_APP_ID", "TELNYX_PUBLIC_KEY"]
    : ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_NUMMER"];
  return noetig.every((n) => !!process.env[n]?.trim());
}

/* ---------- Modellwahl ---------- */

router.get("/lukas/modelle", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const anbieter = await modellKatalog(req.query.neu === "1");
    res.json({ anbieter, wahl: modellWahlJetzt(), plaetze: modellPlaetze() });
  } catch (err) { fehler(res, err, 500); }
});

router.put("/lukas/modellwahl", async (req, res) => {
  try {
    const roh = (req.body?.wahl ?? {}) as Record<string, unknown>;
    if (typeof roh !== "object" || Array.isArray(roh)) throw new Error("wahl muss ein Objekt sein");
    const wahl: Record<string, string> = {};
    for (const [platz, wert] of Object.entries(roh)) {
      if (!(WAHL_PLAETZE as readonly string[]).includes(platz)) throw new Error(`Unbekannte Aufgabe: ${platz}`);
      if (wert === null || wert === undefined || wert === "") continue;
      if (!istModellSpec(wert)) throw new Error(`Ungültige Modellangabe für ${platz}: erwartet "anbieter:modell"`);
      if (!anbieterVerbunden(wert)) throw new Error(`Anbieter für ${platz} ist nicht verbunden. Schlüssel beim Hoster hinterlegen.`);
      wahl[platz] = wert.trim();
    }
    const gespeichert = await speichereModellWahl(wahl);
    res.json({ wahl: gespeichert, plaetze: modellPlaetze() });
  } catch (err) { fehler(res, err); }
});

/* ---------- KI verbinden: Schluessel, Anmeldung, lokal ---------- */

router.get("/lukas/ki/zugaenge", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(kiZugaengeUebersicht());
});

router.put("/lukas/ki/zugaenge/:id", async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { modelle } = await verbindeKi({ id: String(req.params.id), schluessel: body.schluessel, basisUrl: body.basisUrl, bezeichnung: body.bezeichnung });
    await modellKatalog(true).catch(() => undefined);
    res.json({ ...kiZugaengeUebersicht(), modelle });
  } catch (err) {
    if (err instanceof ZugangsFehler) return void res.status(400).json({ error: err.message });
    fehler(res, err, 500);
  }
});

router.delete("/lukas/ki/zugaenge/:id", async (req, res) => {
  try {
    const weg = await trenneKi(String(req.params.id));
    if (!weg) return void res.status(404).json({ error: "Nicht verbunden" });
    await modellKatalog(true).catch(() => undefined);
    res.json(kiZugaengeUebersicht());
  } catch (err) { fehler(res, err, 500); }
});

router.get("/lukas/ki/lokal", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json({ gefunden: await sucheLokal() }); }
  catch (err) { fehler(res, err, 500); }
});

router.post("/lukas/ki/openrouter/code", async (req, res) => {
  try {
    const { modelle } = await openrouterAnmeldung(req.body?.code, req.body?.verifier);
    await modellKatalog(true).catch(() => undefined);
    res.json({ ...kiZugaengeUebersicht(), modelle });
  } catch (err) {
    if (err instanceof ZugangsFehler) return void res.status(400).json({ error: err.message });
    fehler(res, err, 500);
  }
});

/* ---------- Betrieb: Herzschlag, Ruhetakt, Premium-Eskalation ---------- */

router.get("/lukas/betrieb", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  const { herzschlagStand } = await import("../lib/autonomy");
  const stand = herzschlagStand();
  res.json(betriebUebersicht({ naechsterHerzschlag: stand.naechster, letzterLauf: stand.letzter }));
});

router.put("/lukas/betrieb", async (req, res) => {
  try {
    const roh = req.body ?? {};
    if (typeof roh !== "object" || Array.isArray(roh)) throw new Error("Erwartet ein Objekt");
    for (const k of Object.keys(roh)) {
      if (!["herzschlagMin", "ruhetaktMin", "premiumErlaubt"].includes(k)) throw new Error(`Unbekannte Einstellung: ${k}`);
    }
    if ("premiumErlaubt" in roh && typeof roh.premiumErlaubt !== "boolean") throw new Error("premiumErlaubt muss true oder false sein");
    for (const k of ["herzschlagMin", "ruhetaktMin"] as const) {
      if (k in roh && !(typeof roh[k] === "number" && Number.isFinite(roh[k]) && roh[k] >= 0)) throw new Error(`${k} muss eine Zahl ab 0 sein`);
    }
    await speichereBetrieb(roh);
    const { herzschlagStand } = await import("../lib/autonomy");
    const stand = herzschlagStand();
    res.json(betriebUebersicht({ naechsterHerzschlag: stand.naechster, letzterLauf: stand.letzter }));
  } catch (err) { fehler(res, err); }
});

/* ---------- Einrichtung / Profil ---------- */

router.get("/lukas/einrichtung", (_req, res) => {
  res.set("Cache-Control", "no-store");
  const profil = profilJetzt();
  res.json({
    eingerichtet: !!profil?.eingerichtet,
    profil,
    urheber: { ...URHEBER, zeile: URHEBER_ZEILE },
    anbieter: ANBIETER,
    bereiche: BEREICHE,
    firmenwissen: wissenJetzt().length,
    telefon: { eingerichtet: telefonEingerichtet() },
  });
});

router.put("/lukas/profil", async (req, res) => {
  try {
    const { eingerichtet: _ignoriert, ...felder } = (req.body ?? {}) as ProfilEingabe;
    res.json({ profil: await speichereProfil(felder) });
  } catch (err) { fehler(res, err); }
});

router.post("/lukas/einrichtung/abschliessen", async (req, res) => {
  try {
    // Erst pruefen, dann speichern: ein abgelehnter Abschluss darf die
    // Einrichtung nicht trotzdem als erledigt markieren.
    const eingabe = (req.body ?? {}) as ProfilEingabe;
    const name = typeof eingabe.name === "string" && eingabe.name.trim() ? eingabe.name : profilJetzt()?.name;
    if (!name?.trim()) return void res.status(400).json({ error: "Bitte gib einen Namen ein." });
    const profil = await speichereProfil({ ...eingabe, eingerichtet: true });
    res.json({ profil });
  } catch (err) { fehler(res, err); }
});

/** Assistent erneut zeigen, ohne etwas zu loeschen. */
router.post("/lukas/einrichtung/erneut", async (_req, res) => {
  try { res.json({ profil: await speichereProfil({ eingerichtet: false }) }); }
  catch (err) { fehler(res, err); }
});

/* ---------- Firmenwissen ---------- */

router.get("/lukas/firmenwissen", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ eintraege: await ladeWissen(), bereiche: BEREICHE });
});

router.post("/lukas/firmenwissen", async (req, res) => {
  try { res.status(201).json({ eintrag: await legeWissenAn(req.body as WissensEingabe) }); }
  catch (err) { fehler(res, err); }
});

router.patch("/lukas/firmenwissen/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: "Ungültige ID" });
  try {
    const eintrag = await aendereWissen(id, req.body as Partial<WissensEingabe>);
    if (!eintrag) return void res.status(404).json({ error: "Nicht gefunden" });
    res.json({ eintrag });
  } catch (err) { fehler(res, err); }
});

router.delete("/lukas/firmenwissen/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: "Ungültige ID" });
  res.status((await loescheWissen(id)) ? 204 : 404).end();
});

/**
 * Vorschau: Text, Dateiinhalt oder URL → gegliederte Eintraege.
 * Body: { art: "text"|"datei"|"url", text?, dateiname?, url?, gliedern?: boolean }
 */
router.post("/lukas/firmenwissen/import/vorschau", gross, async (req, res) => {
  const b = (req.body ?? {}) as { art?: string; text?: string; dateiname?: string; url?: string; gliedern?: boolean };
  try {
    let text = "";
    let titel = "Importiertes Wissen";
    if (b.art === "url") {
      if (!b.url) throw new Error("Adresse fehlt.");
      text = await leseSeiteFuerWissen(b.url);
      titel = b.url;
    } else {
      text = String(b.text ?? "");
      if (b.art === "datei" && b.dateiname) titel = b.dateiname.replace(/\.[a-z0-9]+$/i, "");
    }
    if (!text.trim()) throw new Error("Kein Inhalt gefunden.");
    if (b.gliedern === false) {
      return void res.json({ vorschlaege: [{ titel: titel.slice(0, 200), inhalt: text.slice(0, 40_000), bereich: "sonstiges" }], methode: "roh" });
    }
    res.json(await gliedereFirmenwissen(text, titel));
  } catch (err) { fehler(res, err); }
});

/** Speichern der bestaetigten Vorschau. Body: { eintraege: [...], quelle, quelleDetail } */
router.post("/lukas/firmenwissen/import", gross, async (req, res) => {
  const b = (req.body ?? {}) as { eintraege?: WissensEingabe[]; quelle?: string; quelleDetail?: string };
  const liste = Array.isArray(b.eintraege) ? b.eintraege.slice(0, 100) : [];
  if (!liste.length) return void res.status(400).json({ error: "Keine Einträge." });
  let gespeichert = 0;
  const fehlerListe: string[] = [];
  for (const e of liste) {
    try {
      await legeWissenAn({ ...e, quelle: b.quelle ?? e.quelle ?? "import", quelleDetail: b.quelleDetail ?? e.quelleDetail ?? null });
      gespeichert++;
    } catch (err) {
      fehlerListe.push(`${String(e?.titel ?? "?").slice(0, 60)}: ${err instanceof Error ? err.message : "Fehler"}`);
    }
  }
  res.json({ gespeichert, fehler: fehlerListe });
});

/* ---------- Erinnerungen aus anderen KI-Apps ---------- */

router.post("/lukas/erinnerungen/vorschau", gross, async (req, res) => {
  try { res.json(await zerlegeErinnerungen(req.body?.text, req.body?.anbieter)); }
  catch (err) { fehler(res, err); }
});

router.post("/lukas/erinnerungen/import", gross, async (req, res) => {
  try { res.json({ gespeichert: await speichereErinnerungen(req.body?.eintraege, req.body?.anbieter) }); }
  catch (err) { fehler(res, err, 500); }
});

/* ---------- Export, Import, Zuruecksetzen ---------- */

router.get("/lukas/sicherung/uebersicht", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json({ persoenlich: await zaehlePersoenliches() }); }
  catch (err) { fehler(res, err, 500); }
});

router.get("/lukas/sicherung/export", async (req: Request, res: Response) => {
  const datum = new Date().toISOString().slice(0, 10);
  res.set({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="lukas-export-${datum}.json"`,
    "Cache-Control": "no-store",
  });
  let abgebrochen = false;
  req.on("close", () => { abgebrochen = true; });
  try {
    const stand = await schreibeExport(async (teil) => {
      if (abgebrochen) throw new Error("Download abgebrochen");
      if (!res.write(teil)) await new Promise<void>((ok) => res.once("drain", () => ok()));
    });
    logger.info(stand, "Lukas-Export erstellt");
    res.end();
  } catch (err) {
    logger.error({ err }, "Lukas-Export fehlgeschlagen");
    // Kopfzeilen sind schon raus: die Datei endet absichtlich als ungueltiges
    // JSON, damit niemand einen halben Export fuer vollstaendig haelt.
    res.destroy(err instanceof Error ? err : undefined);
  }
});

router.post("/lukas/sicherung/import/vorschau", gross, (req, res) => {
  try {
    const d = pruefeExport(req.body?.daten);
    res.json({ uebersicht: exportUebersicht(d), erstelltAm: (d as { erstelltAm?: string }).erstelltAm ?? null });
  } catch (err) { fehler(res, err); }
});

router.post("/lukas/sicherung/import", gross, async (req, res) => {
  const a = (req.body?.auswahl ?? {}) as Partial<ImportAuswahl>;
  const auswahl: ImportAuswahl = {
    profil: a.profil === true, firmenwissen: a.firmenwissen === true, erinnerungen: a.erinnerungen === true,
    ziele: a.ziele === true, tagebuch: a.tagebuch === true, skills: a.skills === true,
  };
  if (!Object.values(auswahl).some(Boolean)) return void res.status(400).json({ error: "Nichts ausgewählt." });
  try { res.json({ eingelesen: await leseExportEin(req.body?.daten, auswahl) }); }
  catch (err) { fehler(res, err); }
});

/**
 * Persoenliches zuruecksetzen. Telefonkontakte, Anfragen, Belege,
 * Einstellungen und Zugaenge bleiben. Verlangt das Bestaetigungswort.
 */
router.post("/lukas/sicherung/zuruecksetzen", async (req, res) => {
  if (req.body?.bestaetigung !== "ZURUECKSETZEN") {
    return void res.status(400).json({ error: "Bestätigung fehlt (ZURUECKSETZEN)." });
  }
  try { res.json({ geloescht: await setzePersoenlichesZurueck() }); }
  catch (err) { fehler(res, err, 500); }
});

export default router;
