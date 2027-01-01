// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { nimbleEnabled } from "@workspace/lukas-core/research/nimble-config";
import { moduleEnabled } from "../lib/modules";
import { routesSetupWizardMessages as localizedCopy } from "../locales/de";
/*
 * Set up, profile, company knowledge, import of reminders, export/import and reset. Everything is
 * behind lukasAuth (private). Grosse Bodies reads this router first (see GROSSER_BODY in app.ts),
 * i.e. only after registration.
 */
import express, { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { AUTHOR, AUTHOR_LINE } from "../../../../lib/lukas-core/src/author";
import { profileNow } from "../lib/operator";
import {
  AREAS, changeKnowledge, loadKnowledge, createKnowledge, deleteKnowledge, saveRuntime, saveModelChoice, saveProfile, knowledgeNow,
  type ProfileInput, type KnowledgeInput,
} from "../lib/profile";
import { PROVIDER, saveMemories, splitMemories } from "../lib/memory-import";
import { publicSourcesOverview, refreshPublicSources } from "../lib/public-sources";
import { structureCompanyKnowledge, readPageForKnowledge } from "../lib/company-knowledge-import";
import {
  exportOverview, importBackup, checkExport, writeExport, resetPersonalData, countPersonal,
  type ImportSelection,
} from "../lib/backup";
import { logger } from "../lib/logger";
import { isColour, runtimeNow, runtimeOverview } from "../lib/runtime-settings";
import { ESCALATION_MODES, isEscalationMode } from "../../../../lib/lukas-core/src/model/escalation";
import { backgroundSpending } from "@workspace/lukas-core/usage/spend-policy";
import { CredentialError as AccessError, aiCredentialsOverview, openRouterLogin, searchLocal, disconnectAi, connectAi } from "../lib/ai-credentials";
import { addOwnServer, isOwnServerId, ownServersOverview, removeOwnServer } from "../lib/own-servers";
import { inferenceMode } from "@workspace/lukas-core/model/inference-mode";
import { connectedProvider, providerConnected, modelCatalog, modelSlots } from "../lib/model-catalog";
import { CHOICE_SLOTS, isModelSpec, modelChoiceNow } from "../../../../lib/lukas-core/src/model/model-selection";

const router = Router();
const gross = express.json({ limit: "30mb" });

function errorForAgent(res: Response, err: unknown, status = 400) {
  const msg = err instanceof Error ? err.message : localizedCopy.msgErrorForUnknownError;
  res.status(status).json({ error: msg.slice(0, 300) });
}

function phoneConfigured(): boolean {
  const provider = (process.env.LUKAS_TELEFON_ANBIETER ?? "twilio").trim();
  const needed = provider === "telnyx"
    ? ["TELNYX_API_KEY", "TELNYX_NUMMER", "TELNYX_APP_ID", "TELNYX_PUBLIC_KEY"]
    : ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_NUMMER"];
  return needed.every((n) => !!process.env[n]?.trim());
}

/* ---------- Modellwahl ---------- */

router.get("/lukas/modelle", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const provider = await modelCatalog(req.query.neu === "1");
    res.json({ inferenceMode: inferenceMode(), anbieter: provider, wahl: modelChoiceNow(), plaetze: modelSlots() });
  } catch (err) { errorForAgent(res, err, 500); }
});

router.put("/lukas/modellwahl", async (req, res) => {
  try {
    const raw = (req.body?.wahl ?? {}) as Record<string, unknown>;
    if (typeof raw !== "object" || Array.isArray(raw)) throw new Error(localizedCopy.choiceMustObject);
    const choice: Record<string, string> = {};
    for (const [slot, value] of Object.entries(raw)) {
      if (!(CHOICE_SLOTS as readonly string[]).includes(slot)) throw new Error(localizedCopy.unknownTask(`${slot}`));
      if (value === null || value === undefined || value === "") continue;
      if (!isModelSpec(value)) throw new Error(localizedCopy.invalidModelSpecificationExpectedProvider(`${slot}`));
      if (!providerConnected(value)) throw new Error(localizedCopy.providerNotConnected(`${slot}`));
      choice[slot] = value.trim();
    }
    const saved = await saveModelChoice(choice);
    res.json({ wahl: saved, plaetze: modelSlots() });
  } catch (err) { errorForAgent(res, err); }
});

/* - - -- - Connecting AI: key, login, local, own servers - */

const aiOverview = () => ({
  ...aiCredentialsOverview(), server: ownServersOverview(),
  ...(moduleEnabled("web") && nimbleEnabled()
    ? { research: [{ id: "search-nimble-v1", name: "Nimble" }] } : {}),
});

router.get("/lukas/ki/zugaenge", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(aiOverview());
});

router.put("/lukas/ki/zugaenge/:id", async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const input = { id: String(req.params.id), schluessel: body.schluessel, basisUrl: body.basisUrl, bezeichnung: body.bezeichnung };
    if (input.id === "server") {
      const { modelle: count } = await addOwnServer(input);
      return void res.json({ ...aiOverview(), modelle: count });
    }
    const { modelle: models } = await connectAi(input);
    await modelCatalog(true).catch(() => undefined);
    res.json({ ...aiOverview(), modelle: models });
  } catch (err) {
    if (err instanceof AccessError) return void res.status(400).json({ error: err.message });
    errorForAgent(res, err, 500);
  }
});

router.delete("/lukas/ki/zugaenge/:id", async (req, res) => {
  try {
    const id = String(req.params.id), own = isOwnServerId(id);
    const away = own ? await removeOwnServer(id) : await disconnectAi(id);
    if (!away) return void res.status(404).json({ error: localizedCopy.notConnected });
    if (!own) await modelCatalog(true).catch(() => undefined);
    res.json(aiOverview());
  } catch (err) { errorForAgent(res, err, 500); }
});

router.get("/lukas/ki/lokal", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json({ gefunden: await searchLocal() }); }
  catch (err) { errorForAgent(res, err, 500); }
});

const loginLimit = rateLimit({ windowMs: 60_000, limit: 20, keyGenerator: () => "owner", standardHeaders: "draft-7", legacyHeaders: false });
router.post("/lukas/ki/openrouter/code", loginLimit, async (req, res) => {
  try {
    const { modelle: models } = await openRouterLogin(req.body?.code, req.body?.verifier);
    await modelCatalog(true).catch(() => undefined);
    res.json({ ...aiOverview(), modelle: models });
  } catch (err) {
    if (err instanceof AccessError) return void res.status(400).json({ error: err.message });
    errorForAgent(res, err, 500);
  }
});

/* - - - - - - - Operation: heartbeat, resting beat, premium models - -- --- */

router.get("/lukas/betrieb", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ...runtimeOverview(), autonomousSpending: await backgroundSpending(), kiVerbunden: connectedProvider().length > 0 });
});

router.put("/lukas/betrieb", async (req, res) => {
  try {
    const raw = req.body ?? {};
    if (typeof raw !== "object" || Array.isArray(raw)) throw new Error(localizedCopy.expectObject);
    for (const k of Object.keys(raw)) {
      if (!["herzschlagMin", "ruhetaktMin", "premium", "premiumErlaubt", "farbe"].includes(k)) throw new Error(`Unbekannte Einstellung: ${k}`);
    }
    if ("premiumErlaubt" in raw && typeof raw.premiumErlaubt !== "boolean") throw new Error(localizedCopy.mustTrueFalse("premiumErlaubt"));
    if ("premium" in raw && !isEscalationMode(raw.premium)) throw new Error(localizedCopy.mustOneOf("premium", ESCALATION_MODES.join(", ")));
    if ("farbe" in raw && !isColour(raw.farbe)) throw new Error(localizedCopy.mustColour);
    for (const k of ["herzschlagMin", "ruhetaktMin"] as const) {
      if (k in raw && !(typeof raw[k] === "number" && Number.isFinite(raw[k]) && raw[k] >= 0)) throw new Error(localizedCopy.mustNumber(`${k}`));
    }
    await saveRuntime(raw);
    res.json({ ...runtimeOverview(), autonomousSpending: await backgroundSpending(), kiVerbunden: connectedProvider().length > 0 });
  } catch (err) { errorForAgent(res, err); }
});

/* - - - - - - - Facility / Profile - -- --- */

router.get("/lukas/einrichtung", (_req, res) => {
  res.set("Cache-Control", "no-store");
  const profile = profileNow();
  res.json({
    eingerichtet: !!profile?.eingerichtet,
    profil: profile,
    urheber: { ...AUTHOR, zeile: AUTHOR_LINE },
    anbieter: PROVIDER,
    bereiche: AREAS,
    firmenwissen: knowledgeNow().length,
    telefon: { eingerichtet: phoneConfigured() },
    farbe: runtimeNow().farbe,
  });
});

router.put("/lukas/profil", async (req, res) => {
  try {
    const { eingerichtet: _ignored, ...fields } = (req.body ?? {}) as ProfileInput;
    res.json({ profil: await saveProfile(fields) });
  } catch (err) { errorForAgent(res, err); }
});

router.post("/lukas/einrichtung/abschliessen", async (req, res) => {
  try {
    // First check, then save: a rejected conclusion must not mark the facility as completed.
    const input = (req.body ?? {}) as ProfileInput;
    const name = typeof input.name === "string" && input.name.trim() ? input.name : profileNow()?.name;
    if (!name?.trim()) return void res.status(400).json({ error: localizedCopy.pleaseEnterName });
    const profile = await saveProfile({ ...input, eingerichtet: true });
    res.json({ profil: profile });
  } catch (err) { errorForAgent(res, err); }
});

/** Show your assistant again without deleting anything. */
router.post("/lukas/einrichtung/erneut", async (_req, res) => {
  try { res.json({ profil: await saveProfile({ eingerichtet: false }) }); }
  catch (err) { errorForAgent(res, err); }
});

/* ---------- Firmenwissen ---------- */

router.get("/lukas/firmenwissen", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ eintraege: await loadKnowledge(), bereiche: AREAS });
});

/** What the visitor chat reads on its own: the operator's websites and public GitHub profile. */
router.get("/lukas/firmenwissen/quellen", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ quellen: publicSourcesOverview() });
});

router.post("/lukas/firmenwissen/quellen/pruefen", async (_req, res) => {
  try {
    await refreshPublicSources();
    res.json({ quellen: publicSourcesOverview() });
  } catch (err) { errorForAgent(res, err); }
});

router.post("/lukas/firmenwissen", async (req, res) => {
  try { res.status(201).json({ eintrag: await createKnowledge(req.body as KnowledgeInput) }); }
  catch (err) { errorForAgent(res, err); }
});

router.patch("/lukas/firmenwissen/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: localizedCopy.invalidId });
  try {
    const entry = await changeKnowledge(id, req.body as Partial<KnowledgeInput>);
    if (!entry) return void res.status(404).json({ error: localizedCopy.notFound });
    res.json({ eintrag: entry });
  } catch (err) { errorForAgent(res, err); }
});

router.delete("/lukas/firmenwissen/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: localizedCopy.invalidId });
  res.status((await deleteKnowledge(id)) ? 204 : 404).end();
});

/**
 * Preview: Text, file content or URL → structured entries. Body: { art: "text"|"file"|"url", text?,
 * filename?, url?, structure?: boolean }
 */
router.post("/lukas/firmenwissen/import/vorschau", gross, async (req, res) => {
  const b = (req.body ?? {}) as { art?: string; text?: string; dateiname?: string; url?: string; gliedern?: boolean };
  try {
    let text = "";
    let title = "Importiertes Wissen";
    if (b.art === "url") {
      if (!b.url) throw new Error(localizedCopy.addressMissing);
      text = await readPageForKnowledge(b.url);
      title = b.url;
    } else {
      text = String(b.text ?? "");
      if (b.art === "datei" && b.dateiname) title = b.dateiname.replace(/\.[a-z0-9]+$/i, "");
    }
    if (!text.trim()) throw new Error(localizedCopy.noContentFound);
    if (b.gliedern === false) {
      return void res.json({ vorschlaege: [{ titel: title.slice(0, 200), inhalt: text.slice(0, 40_000), bereich: "sonstiges" }], methode: "roh" });
    }
    res.json(await structureCompanyKnowledge(text, title));
  } catch (err) { errorForAgent(res, err); }
});

/** Save the confirmed preview. Body: {introduction: [...], source, sourceDetail } */
router.post("/lukas/firmenwissen/import", gross, async (req, res) => {
  const b = (req.body ?? {}) as { eintraege?: KnowledgeInput[]; quelle?: string; quelleDetail?: string };
  const list = Array.isArray(b.eintraege) ? b.eintraege.slice(0, 100) : [];
  if (!list.length) return void res.status(400).json({ error: localizedCopy.noEntries });
  let saved = 0;
  const errorList: string[] = [];
  for (const e of list) {
    try {
      // Import previews can contain model-generated fields. Visibility is
      // chosen separately by the operator on the company knowledge page.
      await createKnowledge({ ...e, oeffentlich:false, quelle: b.quelle ?? e.quelle ?? "import", quelleDetail: b.quelleDetail ?? e.quelleDetail ?? null });
      saved++;
    } catch (err) {
      errorList.push(`${String(e?.titel ?? "?").slice(0, 60)}: ${err instanceof Error ? err.message : "Fehler"}`);
    }
  }
  res.json({ gespeichert: saved, fehler: errorList });
});

/* - - -- - Reminders from other AI apps - */

router.post("/lukas/erinnerungen/vorschau", gross, async (req, res) => {
  try { res.json(await splitMemories(req.body?.text, req.body?.anbieter)); }
  catch (err) { errorForAgent(res, err); }
});

router.post("/lukas/erinnerungen/import", gross, async (req, res) => {
  try { res.json({ gespeichert: await saveMemories(req.body?.eintraege, req.body?.anbieter) }); }
  catch (err) { errorForAgent(res, err, 500); }
});

/* - - -- - Export, import, reset - */

router.get("/lukas/sicherung/uebersicht", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json({ persoenlich: await countPersonal() }); }
  catch (err) { errorForAgent(res, err, 500); }
});

router.get("/lukas/sicherung/export", async (req: Request, res: Response) => {
  const datum = new Date().toISOString().slice(0, 10);
  res.set({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="lukas-export-${datum}.json"`,
    "Cache-Control": "no-store",
  });
  let aborted = false;
  res.once("close", () => { aborted = true; });
  try {
    const exportSummary = await writeExport(async (part) => {
      if (aborted) throw new Error("Download abgebrochen");
      if (!res.write(part)) await new Promise<void>((ok, fail) => {
        const finish = (error?: Error) => {
          clearTimeout(timer);
          res.off("close", closed);
          res.off("drain", drained);
          if (error) fail(error); else ok();
        };
        const closed = () => finish(Error("Export interrupted"));
        const drained = () => finish();
        const timer = setTimeout(closed, 30_000);
        res.once("close", closed);
        res.once("drain", drained);
      });
    });
    logger.info(exportSummary, "Lukas export created");
    res.end();
  } catch (err) {
    logger.error({ err }, "Lukas export failed");
    // Headers are already out: the file ends intentionally as an unguaranteed JSON, so that no one
    // considers half an export to be complete.
    res.destroy(err instanceof Error ? err : undefined);
  }
});

router.post("/lukas/sicherung/import/vorschau", gross, (req, res) => {
  try {
    const d = checkExport(req.body?.daten);
    res.json({ uebersicht: exportOverview(d), erstelltAm: (d as { erstelltAm?: string }).erstelltAm ?? null });
  } catch (err) { errorForAgent(res, err); }
});

router.post("/lukas/sicherung/import", gross, async (req, res) => {
  const a = (req.body?.auswahl ?? {}) as Partial<ImportSelection>;
  const selection: ImportSelection = {
    profil: a.profil === true, firmenwissen: a.firmenwissen === true, erinnerungen: a.erinnerungen === true,
    ziele: a.ziele === true, tagebuch: a.tagebuch === true, skills: a.skills === true,
  };
  if (!Object.values(selection).some(Boolean)) return void res.status(400).json({ error: localizedCopy.nothingSelected });
  try { res.json({ eingelesen: await importBackup(req.body?.daten, selection) }); }
  catch (err) { errorForAgent(res, err); }
});

/**
 * Reset personal. Remain telephone contacts, requests, receipts, settings and trains. Require the
 * confirmation word.
 */
router.post("/lukas/sicherung/zuruecksetzen", async (req, res) => {
  if (req.body?.bestaetigung !== "ZURUECKSETZEN") {
    return void res.status(400).json({ error: localizedCopy.confirmationMissingCause });
  }
  try { res.json({ geloescht: await resetPersonalData() }); }
  catch (err) { errorForAgent(res, err, 500); }
});

export default router;
