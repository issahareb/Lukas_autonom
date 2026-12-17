// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fallstudienBericht, nehmeAuftragAb } from "../lib/verbrauch-fallstudie";
import { fuehreMeldungenZusammen } from "../lib/meldungen-merge";
import { meldungIstVeraltet } from "../lib/meldungs-status";
import { verbrauchsbericht, bestaetigeGuthaben } from "../lib/verbrauchsbericht";
import { Router } from "express";
import { db, verbrauchBerichte } from "@workspace/db";
import {
  memoriesTable,
  goalsTable,
  diaryTable,
  mediaJobsTable,
  emotionsTable,
  claimsTable,
} from "@workspace/db";
import { eq, desc, ilike, and, ne } from "drizzle-orm";
import { getLukasStatus, DEFAULT_STATUS } from "../lib/lukas-status";
import { getCharacter } from "../lib/emotion-engine";
import { runReflection } from "../lib/reflection";
import { getDebugLog, recordDebugEvent } from "../lib/debug-log";
import { listeMeldungen, beantworteMeldung, bestaetigeMeldung } from "../lib/melden";
import { kennzahlen } from "../lib/kennzahlen";
import { wartendes } from "../lib/wartet";
import { listeZugaenge, setzeZugang, loescheZugang } from "../lib/zugaenge";
import { tresorBereit } from "../lib/tresor";
import { baueGehirn, gehirnVault } from "../lib/gehirn";
import { themenPdf } from "../lib/gehirn-pdf";
import { packeZip } from "../lib/zip";
import { buildSystemPrompt } from "../lib/system-prompt";
import { z } from "zod";
import { logger } from "../lib/logger";
import { createLiveWebRtcSession, closeLiveSession } from "../lib/ai/live-session";

const router = Router();

// ── STATUS ─────────────────────────────────────────────────────────────────
router.get("/lukas/status", async (req, res) => {
  try {
    const statusRow = await getLukasStatus();

    const memoriesCount = await db.$count(memoriesTable);
    const activeGoals = await db
      .select()
      .from(goalsTable)
      .where(eq(goalsTable.status, "active"));

    const status = statusRow ?? { ...DEFAULT_STATUS, updatedAt: new Date() };

    res.json({
      mood: status.mood,
      energy: status.energy,
      obsession: status.obsession,
      note: status.note,
      lastActive: status.updatedAt.toISOString(),
      activeGoalsCount: activeGoals.length,
      memoriesCount: Number(memoriesCount),
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to get status" });
  }
});

// ── DASHBOARD ──────────────────────────────────────────────────────────────
router.get("/lukas/dashboard", async (req, res) => {
  try {
    const statusRow = await getLukasStatus();

    const memoriesCount = await db.$count(memoriesTable);
    const activeGoals = await db
      .select()
      .from(goalsTable)
      .where(eq(goalsTable.status, "active"))
      .orderBy(desc(goalsTable.createdAt))
      .limit(5);

    const recentDiary = await db
      .select()
      .from(diaryTable)
      .orderBy(desc(diaryTable.createdAt))
      .limit(3);

    const recentMemories = await db
      .select()
      .from(memoriesTable)
      .orderBy(desc(memoriesTable.createdAt))
      .limit(5);

    const mediaJobs = await db
      .select()
      .from(mediaJobsTable)
      .orderBy(desc(mediaJobsTable.createdAt))
      .limit(5);

    const recentEmotions = await db
      .select()
      .from(emotionsTable)
      .orderBy(desc(emotionsTable.createdAt))
      .limit(10);

    const character = await getCharacter();

    const status = statusRow ?? { ...DEFAULT_STATUS, updatedAt: new Date() };

    res.json({
      status: {
        mood: status.mood,
        energy: status.energy,
        obsession: status.obsession,
        note: status.note,
        lastActive: status.updatedAt.toISOString(),
        activeGoalsCount: activeGoals.length,
        memoriesCount: Number(memoriesCount),
      },
      recentDiary: recentDiary.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
      })),
      activeGoals: activeGoals.map((g) => ({
        ...g,
        createdAt: g.createdAt.toISOString(),
        updatedAt: g.updatedAt.toISOString(),
      })),
      recentMemories: recentMemories.map((m) => ({
        ...m,
        createdAt: m.createdAt.toISOString(),
      })),
      mediaJobs: mediaJobs.map((j) => ({
        ...j,
        createdAt: j.createdAt.toISOString(),
        updatedAt: j.updatedAt.toISOString(),
      })),
      recentEmotions: recentEmotions.map((e) => ({
        ...e,
        createdAt: e.createdAt.toISOString(),
      })),
      character: character
        ? {
            traits: character.traits,
            selfImage: character.selfImage,
            updatedAt: character.updatedAt.toISOString(),
          }
        : null,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to get dashboard" });
  }
});

// ── EMOTIONS ───────────────────────────────────────────────────────────────
router.get("/lukas/emotions", async (req, res) => {
  try {
    const { limit = "20" } = req.query as Record<string, string>;
    const rows = await db
      .select()
      .from(emotionsTable)
      .orderBy(desc(emotionsTable.createdAt))
      .limit(parseInt(limit) || 20);

    res.json(rows.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })));
  } catch (err) {
    res.status(500).json({ error: "Failed to get emotions" });
  }
});

// ── MEMORIES ───────────────────────────────────────────────────────────────
router.get("/lukas/memories", async (req, res) => {
  try {
    const { category, search, limit = "50", exclude } = req.query as Record<string, string>;

    const conditions = [];
    if (category) conditions.push(eq(memoriesTable.category, category));
    /*
     * Eine Kategorie ausschliessen.
     *
     * Jede Chatnachricht wird als niedrig gewichtete "conversation"-Erinnerung
     * abgelegt, damit Lukas alte Formulierungen wiederfindet. Fuer die Suche
     * ist das richtig, fuer die Uebersicht nicht: ohne diesen Filter besteht
     * eine Seite mit 100 Eintraegen fast nur aus Gespraechsschnipseln, und die
     * kuratierten Fakten sind nicht mehr zu finden.
     */
    if (exclude) conditions.push(ne(memoriesTable.category, exclude));
    if (search) conditions.push(ilike(memoriesTable.content, `%${search}%`));

    const rows = await db
      .select()
      .from(memoriesTable)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(memoriesTable.createdAt))
      .limit(parseInt(limit) || 50);

    res.json(
      rows.map((m) => ({
        ...m,
        createdAt: m.createdAt.toISOString(),
      }))
    );
  } catch (err) {
    res.status(500).json({ error: "Failed to get memories" });
  }
});

router.post("/lukas/memories", async (req, res) => {
  try {
    const { content, category = "personal", importance = 5, tags = [] } = req.body;
    if (!content) return void res.status(400).json({ error: "content required" });

    const [row] = await db
      .insert(memoriesTable)
      .values({ content, category, importance, tags })
      .returning();

    res.status(201).json({ ...row, createdAt: row.createdAt.toISOString() });
  } catch (err) {
    res.status(500).json({ error: "Failed to create memory" });
  }
});

router.delete("/lukas/memories/:id", async (req, res) => {
  try {
    await db.delete(memoriesTable).where(eq(memoriesTable.id, parseInt(req.params.id)));
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: "Failed to delete memory" });
  }
});

// ── GOALS ──────────────────────────────────────────────────────────────────
router.get("/lukas/goals", async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(goalsTable)
      .orderBy(desc(goalsTable.createdAt));

    res.json(
      rows.map((g) => ({
        ...g,
        createdAt: g.createdAt.toISOString(),
        updatedAt: g.updatedAt.toISOString(),
      }))
    );
  } catch (err) {
    res.status(500).json({ error: "Failed to get goals" });
  }
});

router.post("/lukas/goals", async (req, res) => {
  try {
    const { title, description, priority = "medium" } = req.body;
    if (!title || !description)
      return void res.status(400).json({ error: "title and description required" });

    const [row] = await db
      .insert(goalsTable)
      .values({ title, description, priority, status: "active", progress: "just started" })
      .returning();

    res.status(201).json({
      ...row,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to create goal" });
  }
});

router.patch("/lukas/goals/:id", async (req, res) => {
  try {
    const { progress, status, note } = req.body;
    const id = parseInt(req.params.id);

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (progress !== undefined) updates.progress = progress;
    if (status !== undefined) updates.status = status;

    const [row] = await db
      .update(goalsTable)
      .set(updates)
      .where(eq(goalsTable.id, id))
      .returning();

    if (!row) return void res.status(404).json({ error: "Goal not found" });

    res.json({
      ...row,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to update goal" });
  }
});

router.delete("/lukas/goals/:id", async (req, res) => {
  try {
    await db.delete(goalsTable).where(eq(goalsTable.id, parseInt(req.params.id)));
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: "Failed to delete goal" });
  }
});

// ── DIARY ──────────────────────────────────────────────────────────────────
router.get("/lukas/diary", async (req, res) => {
  try {
    const { limit = "20" } = req.query as Record<string, string>;

    const rows = await db
      .select()
      .from(diaryTable)
      .orderBy(desc(diaryTable.createdAt))
      .limit(parseInt(limit) || 20);

    res.json(rows.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })));
  } catch (err) {
    res.status(500).json({ error: "Failed to get diary" });
  }
});

router.post("/lukas/diary", async (req, res) => {
  try {
    const { content, mood = "neutral", energy = "normal" } = req.body;
    if (!content) return void res.status(400).json({ error: "content required" });

    const [row] = await db
      .insert(diaryTable)
      .values({ content, mood, energy })
      .returning();

    res.status(201).json({ ...row, createdAt: row.createdAt.toISOString() });
  } catch (err) {
    res.status(500).json({ error: "Failed to create diary entry" });
  }
});

// ── CLAIMS ─────────────────────────────────────────────────────────────────
router.get("/lukas/claims", async (req, res) => {
  try {
    const { limit = "50" } = req.query as Record<string, string>;
    const rows = await db
      .select()
      .from(claimsTable)
      .orderBy(desc(claimsTable.observedAt))
      .limit(parseInt(limit) || 50);

    res.json(
      rows.map((c) => ({
        id: c.id,
        subject: c.subject,
        predicate: c.predicate,
        value: c.value,
        confidence: c.confidence,
        evidenceLevel: c.evidenceLevel,
        sourceType: c.sourceType,
        status: c.status,
        corroborations: c.corroborations,
        observedAt: c.observedAt.toISOString(),
      })),
    );
  } catch (err) {
    res.status(500).json({ error: "Failed to get claims" });
  }
});

// ── REFLECT ────────────────────────────────────────────────────────────────
// Löst eine echte Selbstreflexion aus: Lukas schreibt einen Tagebucheintrag
// über die letzten Gespräche/Ziele und aktualisiert seinen Status.
router.post("/lukas/reflect", async (req, res) => {
  try {
    const entry = await runReflection(true);
    if (!entry) return void res.status(500).json({ error: "Reflection produced no entry" });
    res.status(201).json({ ...entry, createdAt: entry.createdAt.toISOString() });
  } catch (err) {
    res.status(500).json({ error: "Failed to reflect" });
  }
});

// ── DEBUG-LOG ──────────────────────────────────────────────────────────────
// Letzte Fehler aus Chat/Public-Chat/Custom-LLM/TTS/Voice-Session — im
// Dashboard einsehbar, damit Fehlerursachen (z.B. beim ElevenLabs-Test) ohne
// Railway-Log-Zugriff sichtbar sind. Liegt in der DB, ueberlebt Neustarts.
router.get("/lukas/debug-log", async (req, res) => {
  try {
    res.json(await getDebugLog());
  } catch (err) {
    res.status(500).json({ error: "Failed to get debug log" });
  }
});

/*
 * Was auf Betreiber wartet — für die Startseite.
 *
 * DER ANLASS: Lukas meldet sich, wenn er allein nicht weiterkommt, und bleibt
 * dann stehen. Diese Meldung lag in einem eigenen Tab, die offenen Freigaben
 * in einem zweiten. Beides sah man nur, wenn man ohnehin schon wusste, dass
 * etwas ansteht — und wenn man das wusste, brauchte man die Ansicht nicht
 * mehr. Die Startseite ist die Seite, die man aufmacht, ohne etwas zu wissen.
 *
 * EIN EIGENER ENDPUNKT und nicht ein Feld in /dashboard: eine Freigabe
 * entsteht, während Lukas arbeitet, und ist nach Minuten wieder weg. Das
 * gehört häufiger nachgeladen als sein Tagebuch — und die restliche Übersicht
 * dafür alle zehn Sekunden neu zu berechnen wäre Verschwendung.
 *
 * ABGELAUFENE FREIGABEN WERDEN HIER AUSSORTIERT, nicht erst in der Ansicht.
 * Der Server weiß, wann eine abgelaufen ist; wer das der Oberfläche
 * überlässt, hat dieselbe Regel an zwei Stellen und irgendwann in einer davon
 * falsch. Was hier herauskommt, ist ausnahmslos etwas, das Betreiber jetzt
 * entscheiden KANN — sonst drückt er auf "Erlauben", sieht keinen Fehler und
 * hält für erledigt, was weiter offen ist.
 */
router.get("/lukas/wartet", async (_req, res) => {
  try {
    res.json(await wartendes());
  } catch (err) {
    logger.error({ err }, "Wartendes konnte nicht gelesen werden");
    res.status(500).json({ error: "Failed to load pending items" });
  }
});

/*
 * Zugänge: Anmeldedaten, die Lukas benutzt und nie sieht.
 *
 * DIE LISTE GIBT KEINE WERTE ZURUECK — und das ist keine Bequemlichkeit,
 * sondern der Zweck. Waere sie auslesbar, waere der API-Token nicht mehr nur
 * der Schluessel zu Lukas, sondern zu jedem Konto, das Lukas benutzt. Aendern
 * heisst deshalb ueberschreiben, nicht bearbeiten.
 */
router.get("/lukas/zugaenge", async (_req, res) => {
  try {
    res.json({ bereit: tresorBereit(), zugaenge: await listeZugaenge() });
  } catch (err) {
    logger.error({ err }, "Zugänge konnten nicht gelesen werden");
    res.status(500).json({ error: "Failed to list credentials" });
  }
});

router.put("/lukas/zugaenge", async (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      await setzeZugang({
        sitzung: String(b.sitzung ?? ""),
        feld: String(b.feld ?? ""),
        wert: String(b.wert ?? ""),
        notiz: typeof b.notiz === "string" ? b.notiz : undefined,
      }),
    );
  } catch (err) {
    /*
     * Der Fehlertext geht an die Oberflaeche. Er darf sagen, WAS fehlt
     * (Schluessel, Feldname, Wert) — aber nie den Wert selbst enthalten,
     * deshalb wird hier nichts aus dem Rumpf zurueckgespiegelt.
     */
    const grund = err instanceof Error ? err.message : "Fehler";
    logger.warn({ err }, "Zugang konnte nicht hinterlegt werden");
    res.status(400).json({ error: grund });
  }
});

router.delete("/lukas/zugaenge/:sitzung/:feld", async (req, res) => {
  try {
    const weg = await loescheZugang(String(req.params.sitzung), String(req.params.feld));
    if (!weg) return void res.status(404).json({ error: "Nicht gefunden" });
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "Zugang konnte nicht gelöscht werden");
    res.status(500).json({ error: "Failed to delete credential" });
  }
});

// Same authenticated data source for dashboard, CLI and agent; no browser session required.
router.get("/lukas/verbrauch", async (req, res) => {
  try { res.setHeader("Cache-Control","no-store"); res.json(await verbrauchsbericht(req.query.von === undefined && req.query.bis === undefined ? 14 : {von:req.query.von,bis:req.query.bis})); }
  catch (err) { if (err instanceof RangeError) return void res.status(400).json({error:err.message}); logger.error({ err }, "Verbrauch nicht lesbar"); res.status(503).json({ error: "Verbrauchsdaten gerade nicht verfügbar." }); }
});
router.get("/lukas/verbrauch/fallstudie", async (req,res) => {
  try { res.setHeader("Cache-Control","no-store"); res.json(await fallstudienBericht({von:req.query.von,bis:req.query.bis,vergleichVon:req.query.vergleichVon,vergleichBis:req.query.vergleichBis})); }
  catch (err) { if (err instanceof RangeError) return void res.status(400).json({error:err.message}); logger.error({err},"Fallstudie nicht lesbar"); res.status(503).json({error:"Fallstudie gerade nicht verfügbar."}); }
});
router.get("/lukas/verbrauch/archiv/:id", async(req,res)=>{
  try {
    const [row]=await db.select().from(verbrauchBerichte).where(eq(verbrauchBerichte.id,String(req.params.id))).limit(1);
    if(!row)return void res.status(404).json({error:"Bericht nicht gefunden."});
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Lukas-Bericht",row.id);res.setHeader("X-Lukas-SHA256",row.sha256);
    res.json(row.daten);
  }catch(err){logger.error({err},"Verbrauchsarchiv nicht lesbar");res.status(503).json({error:"Archiv nicht verfügbar."});}
});
// Owner/runner acceptance is append-only. There is intentionally no model tool to grant itself success.
router.post("/lukas/verbrauch/auftraege/:id/abnahme", async(req,res) => {
  try { res.status(201).json(await nehmeAuftragAb(String(req.params.id),req.body)); }
  catch(err) { if(err instanceof RangeError) return void res.status(400).json({error:err.message}); logger.error({err},"Abnahme nicht gespeichert"); res.status(503).json({error:"Abnahme nicht gespeichert."}); }
});

router.put("/lukas/openai-guthaben", async (req, res) => {
  const { usd, organisation } = req.body ?? {};
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < -1000000 || usd > 10000000 ||
      typeof organisation !== "string" || !organisation.trim() || organisation.length > 120) {
    return void res.status(400).json({ error: "Gültigen USD-Betrag und die OpenAI-Organisation angeben." });
  }
  try { res.json(await bestaetigeGuthaben(usd, organisation.trim())); }
  catch (err) { logger.error({ err }, "Guthabenstand nicht gespeichert"); res.status(503).json({ error: "Guthabenstand konnte nicht gespeichert werden." }); }
});

router.get("/lukas/kennzahlen", async (_req, res) => {
  try {
    res.json(await kennzahlen(14));
  } catch (err) {
    logger.error({ err }, "Kennzahlen konnten nicht berechnet werden");
    res.status(500).json({ error: "Failed to compute metrics" });
  }
});

/*
 * Meldungen: was Lukas von Betreiber braucht.
 *
 * Bewusst eine eigene Liste und kein Chat-Verlauf — eine Meldung hat einen
 * Zustand. Sie ist offen, bis Betreiber geantwortet hat, und genau das soll man
 * sehen koennen, ohne zu suchen.
 */
router.get("/lukas/meldungen", async (_req, res) => {
  try {
    const rows = await listeMeldungen();
    res.json(
      rows.map((m) => ({
        ...m,
        createdAt: m.createdAt.toISOString(),
        erledigtAt: m.erledigtAt?.toISOString() ?? null,
        geprueftAt: m.geprueftAt?.toISOString() ?? null,
        veraltet: m.status === "offen" && meldungIstVeraltet(m),
      })),
    );
  } catch (err) {
    logger.error({ err }, "Meldungen konnten nicht gelesen werden");
    res.status(500).json({ error: "Failed to get meldungen" });
  }
});

router.post("/lukas/meldungen/:id/zusammenfassen", async (req, res) => {
  const id = Number(req.params.id), zielId = req.body?.zielId;
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(zielId) || zielId <= 0 || id === zielId) {
    return void res.status(400).json({ error: "Zwei verschiedene Meldungs-IDs erforderlich." });
  }
  try { await fuehreMeldungenZusammen(id, zielId); res.json({ ok: true }); }
  catch (err) { logger.warn({ err }, "Meldungen nicht zusammengefasst"); res.status(409).json({ error: "Meldungen konnten nicht zusammengefasst werden." }); }
});

router.post("/lukas/meldungen/:id/bestaetigen", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return void res.status(400).json({ error: "id ungültig" });
  try { res.json(await bestaetigeMeldung(id)); }
  catch (err) { logger.warn({ err }, "Meldung nicht bestätigt"); res.status(409).json({ error: "Offene Meldung konnte nicht bestätigt werden." }); }
});

router.post("/lukas/meldungen/:id/antwort", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!Number.isFinite(id)) return void res.status(400).json({ error: "id ungültig" });
    const row = await beantworteMeldung(id, String(req.body?.antwort ?? ""));
    res.json({
      ...row,
      createdAt: row.createdAt.toISOString(),
      erledigtAt: row.erledigtAt?.toISOString() ?? null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "Meldung konnte nicht beantwortet werden");
    res.status(500).json({ error: message });
  }
});

/*
 * Gehirn-Snapshot: Knoten und Kanten.
 *
 * Zwei Ausgaenge auf dieselbe Momentaufnahme — der Graph als JSON fuer die
 * Ansicht im Dashboard, und derselbe Graph als Obsidian-Vault zum Mitnehmen.
 * Auf Railway liegt der Vault sonst in einem Container, der beim naechsten
 * Deploy weg ist; als ZIP ist er eine Datei, die Betreiber behalten kann.
 */
router.get("/lukas/gehirn", async (_req, res) => {
  try {
    const gehirn = await baueGehirn();
    // Die Detailansicht liest denselben Inhalt wie der Vault. Nur die
    // Knotenbeschriftung ist kurz; der Erinnerungstext bleibt vollständig.
    res.json(gehirn);
  } catch (err) {
    logger.error({ err }, "Gehirn-Graph konnte nicht gebaut werden");
    recordDebugEvent("gehirn", err);
    res.status(500).json({ error: "Failed to build brain graph" });
  }
});

router.get("/lukas/gehirn/export/:id", async (req, res) => {
  try {
    const gehirn = await baueGehirn();
    const id = String(req.params.id || "");
    const exportiert = themenPdf(gehirn, id);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${exportiert.dateiname.replace(/"/g, "")}"`,
    );
    res.setHeader("Content-Length", String(exportiert.pdf.length));
    res.setHeader("X-Lukas-Export-Nodes", String(exportiert.knoten));
    res.setHeader("X-Lukas-Export-Edges", String(exportiert.kanten));
    res.end(exportiert.pdf);
  } catch (err) {
    if (err instanceof Error && err.message === "Eintrag nicht gefunden.") {
      return void res.status(404).json({ error: "Brain entry not found" });
    }
    logger.error({ err }, "Gehirn-PDF konnte nicht gebaut werden");
    recordDebugEvent("gehirn-pdf", err);
    res.status(500).json({ error: "Failed to build brain PDF" });
  }
});

router.get("/lukas/gehirn/vault.zip", async (_req, res) => {
  try {
    const gehirn = await baueGehirn();
    const zip = packeZip(gehirnVault(gehirn));
    const name = `lukas-gehirn-${gehirn.stand.slice(0, 10)}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Content-Length", String(zip.length));
    res.end(zip);
  } catch (err) {
    logger.error({ err }, "Gehirn-Vault konnte nicht gepackt werden");
    recordDebugEvent("gehirn", err);
    res.status(500).json({ error: "Failed to build vault" });
  }
});

// ── GPT LIVE (authentifizierter privater Sprachkanal) ────────────────────
const LiveOffer = z.object({ sdp: z.string().min(1).max(64_000).startsWith("v=0") });
const LiveClose = z.object({ closeToken: z.string().min(32).max(128) });

router.post("/lukas/live-session", async (req, res) => {
  const parsed = LiveOffer.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Ungültiges SDP-Angebot." });
  res.setHeader("Cache-Control", "no-store");
  try {
    const session = await createLiveWebRtcSession({
      sdp: parsed.data.sdp,
      instructions: await buildSystemPrompt(),
      visibility: "private",
      allowTools: true,
    });
    // Auch ein während der Einrichtung geschlossener Browser darf keine
    // verwaiste kostenpflichtige Sitzung hinterlassen.
    if (res.destroyed) {
      await closeLiveSession(session.sessionId, session.closeToken);
      return;
    }
    res.json(session);
  } catch (err) {
    logger.error({ err }, "Live-Sprachsitzung konnte nicht eingerichtet werden");
    recordDebugEvent("live-session", err);
    if (!res.destroyed) res.status(502).json({
      error: "Die Sprachverbindung konnte nicht aufgebaut werden. Bitte erneut versuchen.",
    });
  }
});

router.post("/lukas/live-session/:sessionId/close", async (req, res) => {
  const parsed = LiveClose.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Ungültige Sitzungsfreigabe." });
  res.setHeader("Cache-Control", "no-store");
  try {
    const closed = await closeLiveSession(String(req.params.sessionId), parsed.data.closeToken);
    res.status(closed ? 204 : 404).end();
  } catch (err) {
    logger.warn({ err }, "Live-Sprachsitzung konnte nicht beendet werden");
    res.status(502).json({ error: "Sprachsitzung konnte nicht beendet werden." });
  }
});

// Alte Clients dürfen kein Live-Modell an einen Realtime-Endpunkt senden.
router.post("/lukas/realtime-session", (_req, res) => {
  res.status(410).json({ error: "Bitte die Seite neu laden. Der Sprachkanal verwendet jetzt GPT Live." });
});

export default router;
