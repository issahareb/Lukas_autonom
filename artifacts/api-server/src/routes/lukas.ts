// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { moduleEnabled } from "../lib/modules";
import { contextIndex, isSpace } from "@workspace/lukas-core/agent/context-space";
import { routesLukasMessages as localizedCopy } from "../locales/de";
import { routesLukasMessages as english } from "../locales/en";
import { caseStudiesReport, recordJobReview } from "../lib/usage-case-study";
import { mergeNotifications } from "../lib/merge-notifications";
import { NoticeUnavailable } from "../lib/notification-policy";
import { noticeIsStale } from "../lib/notification-status";
import { usageReport } from "../lib/usage-report";
import { Router, type Request, type RequestHandler } from "express";
import { db, usageReports, pool } from "@workspace/db";
import { appFeedback } from "@workspace/lukas-core/app-feedback";
import {
  memoriesTable,
  goalsTable,
  diaryTable,
  mediaJobsTable,
  emotionsTable,
  claimsTable,
} from "@workspace/db";
import { eq, desc, ilike, and, ne, isNull, or, lt, sql } from "drizzle-orm";
import { getLukasStatus, DEFAULT_STATUS } from "../lib/lukas-status";
import { runtimeNow } from "../lib/runtime-settings";
import { comfort, getCharacter, moodNow } from "../lib/emotion-engine";
import { runReflection } from "../lib/reflection";
import { getDebugLog, recordDebugEvent } from "../lib/debug-log";
import { listNotifications, answerNotice, confirmNotice } from "../lib/notify";
import { metrics } from "../lib/metrics";
import { pending } from "../lib/pending";
import { reportFacts } from "../lib/report-facts";
import { listCredentials, setAccess, deleteAccess } from "../lib/credentials";
import { vaultReady } from "../lib/vault";
import { buildBrain, brainVault } from "../lib/brain";
import { topicsPdf } from "../lib/brain-pdf";
import { packZip } from "../lib/zip";
import { buildSystemPrompt } from "../lib/system-prompt";
import { z } from "zod";
import { logger } from "../lib/logger";
import { createLiveWebRtcSession, closeLiveSession } from "../lib/ai/live-session";

const router = Router();
for (const [group, paths] of [
  ["voice", ["/lukas/live-session", "/lukas/realtime-session"]],
  ["character", ["/lukas/diary", "/lukas/emotions"]],
  ["inbox", ["/lukas/meldungen"]],
  ["browser", ["/lukas/zugaenge"]],
] as const) {
  if (moduleEnabled(group)) continue;
  const moduleGuard: RequestHandler = (req, res, next) => {
    const path = req.path.toLowerCase();
    if (paths.some(prefix => path === prefix || path.startsWith(prefix + "/"))) res.sendStatus(404);
    else next();
  };
  router.use(moduleGuard);
}

// The private server is single-owner. These routes run behind lukasAuth.
let feedbackReady: Promise<void> | undefined;
function prepareFeedback(){
  return feedbackReady ??= pool.query(`CREATE TABLE IF NOT EXISTS personal_app_feedback (
    id bigserial PRIMARY KEY,request_id uuid NOT NULL UNIQUE,body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 12000),
    screen text NOT NULL, action text NOT NULL, build text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp())`)
    .then(()=>{}).catch(error=>{ feedbackReady=undefined; throw error; });
}
router.post("/lukas/app-feedback",async(req,res)=>{
  const note=appFeedback(req.body);
  if(!note){ res.sendStatus(400); return; }
  const {request,body,screen,action,build}=note;
  await prepareFeedback();
  await pool.query("DELETE FROM personal_app_feedback WHERE at<now()-interval '365 days'");
  const saved=await pool.query(`INSERT INTO personal_app_feedback(request_id,body,screen,action,build)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(request_id) DO NOTHING RETURNING id`,[request,body,screen,action,build]);
  if(!saved.rowCount && !(await pool.query(`SELECT 1 FROM personal_app_feedback WHERE request_id=$1
    AND body=$2 AND screen=$3 AND action=$4 AND build=$5`,[request,body,screen,action,build])).rowCount)
    { res.sendStatus(409); return; }
  res.status(204).end();
});
router.get("/lukas/app-feedback",async(req,res)=>{
  await prepareFeedback();
  const before=String(req.query.before??"");
  if(before&&!/^[1-9][0-9]{0,18}$/.test(before)){ res.sendStatus(400); return; }
  const {rows}=await pool.query(`SELECT id::text AS id,body,screen,action,build,at
    FROM personal_app_feedback WHERE ($1::numeric IS NULL OR id<$1::numeric) AND at>=now()-interval '365 days'
    ORDER BY personal_app_feedback.id DESC LIMIT 31`,[before||null]);
  res.set("Cache-Control","private, no-store").json({items:rows.slice(0,30),next:rows.length>30?rows[29].id:null});
});

// ── STATUS ─────────────────────────────────────────────────────────────────
router.get("/lukas/status", async (req, res) => {
  try {
    const statusRow = await getLukasStatus();

    const memoriesCount = await db.$count(memoriesTable);
    const activeGoals = await db
      .select()
      .from(goalsTable)
      .where(eq(goalsTable.status, "active"));

    const stored = statusRow ?? { ...DEFAULT_STATUS, updatedAt: new Date() };
    const status = { ...stored, ...(await moodNow(statusRow)), updatedAt: stored.updatedAt };

    res.json({
      mood: status.mood,
      energy: status.energy,
      obsession: status.obsession,
      note: status.note,
      lastActive: status.updatedAt.toISOString(),
      activeGoalsCount: activeGoals.length,
      memoriesCount: Number(memoriesCount),
      accent: runtimeNow().farbe,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to get status" });
  }
});

// Somebody strokes his head, in the app or in the dashboard.
router.post("/lukas/comfort", async (_req, res) => {
  try {
    await comfort();
    const { mood, energy, note } = await moodNow(await getLukasStatus());
    res.json({ mood, energy, note });
  } catch (err) {
    logger.warn({ err }, "Comfort not recorded");
    res.status(500).json({ error: "Failed to record comfort" });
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
      .where(and(eq(memoriesTable.contextSpace, "personal"), isNull(memoriesTable.gueltigBis), isNull(memoriesTable.ersetztDurch)))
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

    const stored = statusRow ?? { ...DEFAULT_STATUS, updatedAt: new Date() };
    const status = { ...stored, ...(await moodNow(statusRow)), updatedAt: stored.updatedAt };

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
    const { category, search, limit = "50", exclude, space, before, goal } = req.query as Record<string, string>;

    const conditions = [];
    if ((space !== undefined && space !== "all" && !isSpace(space)) || [before,goal].some(value =>
        value !== undefined && (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647))) {
      return void res.status(400).json({ error: localizedCopy.contextFilterInvalid });
    }
    if (before) conditions.push(lt(memoriesTable.id, Number(before)));
    if (goal) conditions.push(sql`${memoriesTable.goalRefs} @> ARRAY[${Number(goal)}::int]`);
    if (space && space !== "all") {
      conditions.push(isNull(memoriesTable.gueltigBis), isNull(memoriesTable.ersetztDurch));
      const match = eq(memoriesTable.contextSpace, space);
      conditions.push(space === "unsorted" ? or(match, isNull(memoriesTable.contextSpace)) : match);
    }
    if (category) conditions.push(eq(memoriesTable.category, category));
    /*
     * Each chat message is placed as a low-weighted "conversation" reminder to help Lukas retrieve
     * old phrases. This is correct for the search, but not for the overview: without this filter, a
     * page with 100 entries consists almost exclusively of snippets of conversation, and the curated
     * facts can no longer be found.
     */
    if (exclude) conditions.push(ne(memoriesTable.category, exclude));
    if (search) conditions.push(ilike(memoriesTable.content, `%${search}%`));

    const rows = await db
      .select()
      .from(memoriesTable)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(space || before || goal ? desc(memoriesTable.id) : desc(memoriesTable.createdAt))
      .limit(parseInt(limit) || 50);

    res.json(
      rows.map((m) => ({
        superseded: !!(m.gueltigBis || m.ersetztDurch),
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
    if (typeof content !== "string" || !content.trim() || typeof category !== "string" ||
        !Array.isArray(tags) || tags.some(tag => typeof tag !== "string"))
      return void res.status(400).json({ error: localizedCopy.memoryInvalid });

    const [row] = await db
      .insert(memoriesTable)
      .values({ content, category, importance, tags, ...contextIndex(content, category, tags) })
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

// REFLECT
// a diary entry about the last conversations/goals and updates his status.
router.post("/lukas/reflect", async (req, res) => {
  try {
    const entry = await runReflection(true);
    if (!entry) return void res.status(500).json({ error: "Reflection produced no entry" });
    res.status(201).json({ ...entry, createdAt: entry.createdAt.toISOString() });
  } catch (err) {
    res.status(500).json({ error: "Failed to reflect" });
  }
});

// DEBUG-LOG Gemstone Strategy ÷ Fund Skills — – – – – • – – – Gemstone strategy Fund Funds
// Fonds recent errors from chat/public chat/custom LLM/TTS/voice session — to be visible in the
// dashboard so that the causes of error (e.g. ElevenLabs test) are visible without railway log
// access. Located in the DB, survives restarts.
router.get("/lukas/debug-log", async (req, res) => {
  try {
    res.json(await getDebugLog());
  } catch (err) {
    res.status(500).json({ error: "Failed to get debug log" });
  }
});

/*
 * What's waiting for Operator — for the start page. THE ONLESS: Lukas reports when he can't get
 * anywhere on his own, and then stops. This message was in a tab of his own, the open permits in a
 * second tab. You only saw both when you already knew that something was up — and when you knew
 * that, you didn't need the view anymore. The front page is the page you open without knowing
 * anything. OWN FINES and not a field in /dashboard: a permit arises while Lukas works, and is gone
 * after minutes. This is reloaded more often than his diary — and recalculating the rest of the
 * chart every ten seconds would be a waste. The server knows when one expired; whoever leaves that
 * to the surface has the same rule in two places and at some point in one of them wrong. What comes
 * out here is invariably something that operator CAN now decide — otherwise it presses "Allow," sees
 * no error, and considers what is still open to be done.
 */
router.get("/lukas/wartet", async (_req, res) => {
  try {
    const items = await pending();
    const { smsLinks } = await import("../lib/sms-delivery");
    res.json({ ...items, meldungen:await smsLinks(items.meldungen) });
  } catch (err) {
    logger.error({ err }, "Waiting could not be read");
    res.status(500).json({ error: "Failed to load pending items" });
  }
});

/*
 * Accesses: credentials that Lukas uses and never sees. THE LIST DOES NOT GIVE BACK VALUES — and
 * that's not convenience, it's purpose. If it were readable, the API token would no longer be the
 * key to Lukas, but to any account Lukas uses. Therefore, changing means overwriting, not editing.
 */
router.get("/lukas/zugaenge", async (_req, res) => {
  try {
    res.json({ bereit: vaultReady(), zugaenge: await listCredentials() });
  } catch (err) {
    logger.error({ err }, "Accesses could not be read");
    res.status(500).json({ error: "Failed to list credentials" });
  }
});

router.put("/lukas/zugaenge", async (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    res.json(
      await setAccess({
        sitzung: String(b.sitzung ?? ""),
        feld: String(b.feld ?? ""),
        wert: String(b.wert ?? ""),
        notiz: typeof b.notiz === "string" ? b.notiz : undefined,
      }),
    );
  } catch (err) {
    /*
     * The error text goes to the surface, and it can say WHAT is missing (key, field name, value) —
     * but never contains the value itself, so nothing is reflected back from the hull.
     */
    const reason = err instanceof Error ? err.message : "Fehler";
    logger.warn({ err }, "Access could not be deposited");
    res.status(400).json({ error: reason });
  }
});

router.delete("/lukas/zugaenge/:sitzung/:feld", async (req, res) => {
  try {
    const away = await deleteAccess(String(req.params.sitzung), String(req.params.feld));
    if (!away) return void res.status(404).json({ error: localizedCopy.notFound });
    res.status(204).end();
  } catch (err) {
    logger.error({ err }, "Access could not be deleted");
    res.status(500).json({ error: "Failed to delete credential" });
  }
});

// Same authenticated data source for dashboard, CLI and agent; no browser session required.
router.get("/lukas/verbrauch", async (req, res) => {
  try { res.setHeader("Cache-Control","no-store"); res.json(await usageReport(req.query.von === undefined && req.query.bis === undefined ? 14 : {von:req.query.von,bis:req.query.bis})); }
  catch (err) { if (err instanceof RangeError) return void res.status(400).json({error:err.message}); logger.error({ err }, "Consumption not legible"); res.status(503).json({ error: localizedCopy.consumptionDataNotAvailable }); }
});
router.get("/lukas/verbrauch/fallstudie", async (req,res) => {
  try { res.setHeader("Cache-Control","no-store"); res.json(await caseStudiesReport({von:req.query.von,bis:req.query.bis,vergleichVon:req.query.vergleichVon,vergleichBis:req.query.vergleichBis})); }
  catch (err) { if (err instanceof RangeError) return void res.status(400).json({error:err.message}); logger.error({err},"Case study not readable"); res.status(503).json({error:localizedCopy.caseStudyNotAvailable}); }
});
router.get("/lukas/verbrauch/archiv/:id", async(req,res)=>{
  try {
    const [row]=await db.select().from(usageReports).where(eq(usageReports.id,String(req.params.id))).limit(1);
    if(!row)return void res.status(404).json({error:localizedCopy.reportNotFound});
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Lukas-Bericht",row.id);res.setHeader("X-Lukas-SHA256",row.sha256);
    res.json(row.daten);
  }catch(err){logger.error({err},"Consumption archive not readable");res.status(503).json({error:localizedCopy.archiveNotAvailable});}
});
// Owner/runner acceptance is append-only. There is intentionally no model tool to grant itself success.
router.post("/lukas/verbrauch/auftraege/:id/abnahme", async(req,res) => {
  try { res.status(201).json(await recordJobReview(String(req.params.id),req.body)); }
  catch(err) { if(err instanceof RangeError) return void res.status(400).json({error:err.message}); logger.error({err},"Acceptance not stored"); res.status(503).json({error:localizedCopy.acceptanceNotStored}); }
});

router.get("/lukas/kennzahlen", async (_req, res) => {
  try {
    res.json(await metrics(14));
  } catch (err) {
    logger.error({ err }, "Key figures could not be calculated");
    res.status(500).json({ error: "Failed to compute metrics" });
  }
});

/*
 * Messages: what Lukas needs from Operator. Deliberately, a list of your own and no chat history — a
 * message has a state. It's open until Operator responds, and that's what you want to be able to see
 * without searching.
 */
router.get("/lukas/meldungen", async (_req, res) => {
  try {
    const { smsLinks } = await import("../lib/sms-delivery");
    const rows = await smsLinks(await listNotifications());
    res.json(
      rows.map((m) => ({
        ...m,
        createdAt: m.createdAt.toISOString(),
        erledigtAt: m.erledigtAt?.toISOString() ?? null,
        geprueftAt: m.geprueftAt?.toISOString() ?? null,
        veraltet: m.status === "offen" && noticeIsStale(m),
        report: reportFacts(m),
      })),
    );
  } catch (err) {
    logger.error({ err }, "Messages could not be read");
    res.status(500).json({ error: localizedCopy.failedGetMessages });
  }
});

function notificationCopy(req: Request) {
  return req.acceptsLanguages("de", "en") === "en" ? english : localizedCopy;
}

function noticeId(value: string) {
  const id = Number(value);
  return /^[1-9]\d{0,9}$/.test(value) && id <= 2147483647 ? id : null;
}

router.post("/lukas/meldungen/:id/zusammenfassen", async (req, res) => {
  const id = noticeId(req.params.id), goalId = req.body?.zielId;
  if (!id || !Number.isSafeInteger(goalId) || goalId <= 0 || goalId > 2147483647 || id === goalId) {
    return void res.status(400).json({ error: notificationCopy(req).twoDifferentMessageIdsAre });
  }
  try { await mergeNotifications(id, goalId); res.json({ ok: true }); }
  catch (err) { logger.warn({ err }, "Not reported in aggregated form"); res.status(409).json({ error: notificationCopy(req).notificationsCouldNotSummarised }); }
});

router.post("/lukas/meldungen/:id/bestaetigen", async (req, res) => {
  const id = noticeId(req.params.id);
  if (!id) return void res.status(400).json({ error: notificationCopy(req).idInvalid });
  try { res.json(await confirmNotice(id)); }
  catch (err) { logger.warn({ err }, "Notification not confirmed"); res.status(409).json({ error: notificationCopy(req).openNotificationCouldNotConfirmed }); }
});

// Reading a report must never inject a synthetic operator reply into the agent.
router.post("/lukas/meldungen/:id/read", async (req, res) => {
  const id = noticeId(req.params.id);
  if (!id) return void res.status(400).json({ error: notificationCopy(req).idInvalid });
  try {
    const { markReportRead } = await import("../lib/daily-report");
    const { markSmsAlertRead } = await import("../lib/sms-delivery");
    if (!await markReportRead(id) && !await markSmsAlertRead(id)) {
      return void res.status(409).json({ error: notificationCopy(req).missingOpenNotice });
    }
    res.json({ ok: true });
  } catch { res.status(500).json({ error: notificationCopy(req).noticeReadFailed }); }
});

router.post("/lukas/meldungen/:id/antwort", async (req, res) => {
  try {
    const id = noticeId(req.params.id);
    if (!id) return void res.status(400).json({ error: notificationCopy(req).idInvalid });
    if (typeof req.body?.antwort !== "string") return void res.status(400).json({ error: notificationCopy(req).invalidNoticeReply });
    const row = await answerNotice(id, req.body.antwort);
    res.json({
      ...row,
      createdAt: row.createdAt.toISOString(),
      erledigtAt: row.erledigtAt?.toISOString() ?? null,
    });
  } catch (err) {
    if (err instanceof NoticeUnavailable) return void res.status(409).json({ error: notificationCopy(req).noticeReplyUnavailable });
    logger.error({ err }, "Notification could not be answered");
    res.status(500).json({ error: notificationCopy(req).noticeWriteFailed });
  }
});

/*
 * Brain snapshot: Nodes and edges. Two copies of the same snapshot — the graph as JSON for the view
 * in the dashboard, and the same graph as Obsidian Vault to take away. On Railway, the Vault is
 * usually in a container that is gone at the next deploy; as a ZIP, it is a file that Operator can
 * keep.
 */
router.get("/lukas/gehirn", async (_req, res) => {
  try {
    const brain = await buildBrain();
    // The detail view reads the same content as the Vault, only the node label is short; the
    // reminder text remains complete.
    res.json(brain);
  } catch (err) {
    logger.error({ err }, "Brain graph could not be built");
    recordDebugEvent("gehirn", err);
    res.status(500).json({ error: "Failed to build brain graph" });
  }
});

router.get("/lukas/gehirn/export/:id", async (req, res) => {
  try {
    const brain = await buildBrain();
    const id = String(req.params.id || "");
    const exported = topicsPdf(brain, id);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${exported.dateiname.replace(/"/g, "")}"`,
    );
    res.setHeader("Content-Length", String(exported.pdf.length));
    res.setHeader("X-Lukas-Export-Nodes", String(exported.knoten));
    res.setHeader("X-Lukas-Export-Edges", String(exported.kanten));
    res.end(exported.pdf);
  } catch (err) {
    if (err instanceof Error && err.message === localizedCopy.entryMissing) {
      return void res.status(404).json({ error: "Brain entry not found" });
    }
    logger.error({ err }, "Brain PDF could not be built");
    recordDebugEvent("gehirn-pdf", err);
    res.status(500).json({ error: "Failed to build brain PDF" });
  }
});

router.get("/lukas/gehirn/vault.zip", async (_req, res) => {
  try {
    const brain = await buildBrain();
    const zip = packZip(brainVault(brain));
    const name = `lukas-gehirn-${brain.stand.slice(0, 10)}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Content-Length", String(zip.length));
    res.end(zip);
  } catch (err) {
    logger.error({ err }, "Brain Vault Couldn't Be Packed");
    recordDebugEvent("gehirn", err);
    res.status(500).json({ error: "Failed to build vault" });
  }
});

// GPT LIVE (authenticated private voice channel)
const LiveOffer = z.object({ sdp: z.string().min(1).max(64_000).startsWith("v=0") });
const LiveClose = z.object({ closeToken: z.string().min(32).max(128) });

router.post("/lukas/live-session", async (req, res) => {
  if (!moduleEnabled("voice")) return void res.sendStatus(404);
  const parsed = LiveOffer.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: localizedCopy.invalidSdpOffer });
  res.setHeader("Cache-Control", "no-store");
  try {
    const setup = new AbortController();
    const onClose = () => { if (!res.writableFinished) setup.abort(); };
    res.once("close", onClose);
    const instructions = await buildSystemPrompt();
    if (res.destroyed || setup.signal.aborted) return;
    const session = await createLiveWebRtcSession({
      sdp: parsed.data.sdp,
      instructions, connectionSignal: setup.signal,
      visibility: "private",
      allowTools: true,
    });
    // Even a browser that is closed during the setup must not leave an orphaned paid session.
    if (res.destroyed) {
      await closeLiveSession(session.sessionId, session.closeToken);
      return;
    }
    setup.signal.addEventListener("abort", () => {
      void closeLiveSession(session.sessionId, session.closeToken).catch(() => {});
    }, { once: true });
    res.json(session);
  } catch (err) {
    logger.error({ err }, "Live language session could not be set up");
    recordDebugEvent("live-session", err);
    if (!res.destroyed) res.status(502).json({
      error: localizedCopy.voiceConnectionCouldNotSet,
    });
  }
});

router.post("/lukas/live-session/:sessionId/close", async (req, res) => {
  const parsed = LiveClose.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: localizedCopy.invalidSessionRelease });
  res.setHeader("Cache-Control", "no-store");
  try {
    const closed = await closeLiveSession(String(req.params.sessionId), parsed.data.closeToken);
    res.status(closed ? 204 : 404).end();
  } catch (err) {
    logger.warn({ err }, "Live language session could not be terminated");
    res.status(502).json({ error: localizedCopy.languageSessionCouldNotEnded });
  }
});

// Old clients may not send a live model to a real-time endpoint.
router.post("/lukas/realtime-session", (_req, res) => {
  res.status(410).json({ error: localizedCopy.pleaseReloadPageVoiceChannel });
});

export default router;
