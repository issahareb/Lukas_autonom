// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { libEmotionEngineMessages as localizedCopy } from "../locales/de";
import { db } from "@workspace/db";
import {
  emotionsTable,
  characterTable,
  type EmotionRow,
  type CharacterRow,
  type CharacterTraits,
} from "@workspace/db";
import { and, desc, eq, gte } from "drizzle-orm";
import { setLukasStatus } from "./lukas-status";
import { logger } from "./logger";
import { score, inferAuthor } from "./assessment";
import { previousFailures } from "./learning";
import { impact, moodFrom } from "./mood";

const AFFECT_WINDOW_HOURS = 72;
/** Stroking comforts, but nobody strokes himself a record mood. */
const COMFORT_PAUSE_MINUTES = 10;

export type EmotionInput = {
  emotion: string;
  valence: number; // -1 … +1
  intensity: number; // 0 … 1
  cause: string;
  source: "chat" | "goal" | "trading" | "media" | "tool" | "reflection" | "moltbook" | "touch";
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export async function recordEmotion(input: EmotionInput): Promise<EmotionRow> {
  const [row] = await db
    .insert(emotionsTable)
    .values({
      emotion: input.emotion.slice(0, 60),
      valence: clamp(input.valence, -1, 1),
      intensity: clamp(input.intensity, 0, 1),
      cause: input.cause.slice(0, 500),
      source: input.source,
    })
    .returning();

  try {
    await refreshAffect();
  } catch (err) {
    logger.warn({ err }, "Affect refresh failed");
  }
  return row;
}

type WeightedEmotion = EmotionRow & { weight: number };

export type Affect = {
  valence: number; // Weighted mood score -1...+1
  arousal: number; // Like "shaken up" (0...~)
  mood: string;
  energy: string;
  dominant: WeightedEmotion | null;
  recent: WeightedEmotion[]; // The strongest recent emotions
  /** What the mood comes from. null: nothing in particular. */
  reason?: WeightedEmotion | null;
};

export async function computeAffect(): Promise<Affect> {
  const since = new Date(Date.now() - AFFECT_WINDOW_HOURS * 3600 * 1000);
  const rows = await db
    .select()
    .from(emotionsTable)
    .where(gte(emotionsTable.createdAt, since))
    .orderBy(desc(emotionsTable.createdAt))
    .limit(200);
  return moodFrom(rows);
}

/** One plain sentence for the person who looks at him. The exact cause of a failure stays in his own notes. */
export function moodNote(affect: Affect): string {
  const reason = affect.reason;
  if (!reason) return "";
  if (reason.source === "touch") return localizedCopy.moodNoteTouch;
  if (reason.source !== "tool") return reason.cause;
  const tool = reason.cause.split(/[\s:]/, 1)[0];
  return reason.valence < 0 ? localizedCopy.moodNoteToolFailed(tool) : localizedCopy.moodNoteToolWorks(tool);
}

// Persist mood/energy in the status line (dashboard, prompts).
export async function refreshAffect(): Promise<Affect> {
  const affect = await computeAffect();
  await setLukasStatus({ mood: affect.mood, energy: affect.energy, note: moodNote(affect) });
  return affect;
}

/** How he feels at this moment. The stored line is from the last event, and feelings fade in between. */
export async function moodNow(stored: { mood: string; energy: string; note: string; updatedAt: Date } | null): Promise<{ mood: string; energy: string; note: string }> {
  const affect = await computeAffect();
  if (affect.dominant) return { mood: affect.mood, energy: affect.energy, note: moodNote(affect) };
  // Nothing felt for days. What he set himself lately still holds.
  if (stored && Date.now() - stored.updatedAt.getTime() < 12 * 3600 * 1000) return stored;
  return { mood: "curious", energy: "normal", note: "" };
}

/** Somebody strokes him. It does him good, most of all when he is down. */
export async function comfort(): Promise<void> {
  if (!privateKnowledgeAllowed()) return;
  const since = new Date(Date.now() - COMFORT_PAUSE_MINUTES * 60 * 1000);
  const [lately] = await db.select({ id: emotionsTable.id }).from(emotionsTable).where(and(eq(emotionsTable.source, "touch"), gte(emotionsTable.createdAt, since))).limit(1);
  if (lately) return;
  const { valence } = await computeAffect();
  await recordEmotion({ emotion: "geborgenheit", valence: 0.8, intensity: valence < -0.1 ? 0.6 : 0.3, cause: localizedCopy.causeComfort, source: "touch" });
}

function ago(d: Date): string {
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 60) return localizedCopy.agoBeforeMin(`${mins}`);
  const hours = Math.round(mins / 60);
  if (hours < 48) return localizedCopy.agoBeforeH(`${hours}`);
  return localizedCopy.agoDaysAgo(`${Math.round(hours / 24)}`);
}

/*
 * That was the second half-way point: feelings were instantaneous, and then nothing happened to it.
 * "Mood: frustrated" is a line of color — it doesn't change what Lukas does next. A feeling that has
 * no consequences is not one; it is a label, so it says what it means to be a feeling, deliberately
 * as an impetus, not as a command: borders belong in policy.ts. What it says here is the difference
 * between "I'm frustrated" and "I'll be frustrated, ALSO I'll try something different" — and the
 * second is what makes a feeling in the company a feeling in general. The assignment follows the
 * same logic as the derivative in wert.ts: shame requires something different than anger, although
 * both are negative, precisely because of whether the distinction has any purpose at all.
 */
const FOLLOWING: Record<string, string> = {
  frustration:
    localizedCopy.frustrationFollowingReStuckChangePathInstead,
  aerger:
    localizedCopy.aergerFollowingWasnTUpKeepApart,
  scham:
    localizedCopy.schamFollowingWasUpWasImportantSay,
  schuld:
    localizedCopy.schuldFollowingHurtSomeoneThatSWhat,
  enttaeuschung:
    localizedCopy.enttaeuschungFollowingThereWasNothingHaengDidn,
  sorge: localizedCopy.sorgeFollowingCheckBeforeActStillHave,
  ohnmacht:
    localizedCopy.ohnmachtFollowingCanTAnythingMoreHere,
  stolz: localizedCopy.stolzFollowingWorkedSoTakeNextThing,
  zufriedenheit: localizedCopy.zufriedenheitFollowingSRunningUseTurnWhile,
  erleichterung:
    localizedCopy.erleichterungFollowingSGoneWellButNot,
  dankbarkeit: localizedCopy.dankbarkeitFollowingSomeoneHelpedTellThemBefore,
  hoffnung: localizedCopy.hoffnungFollowingCanWorkKeepWarmBut,
  ueberraschung:
    localizedCopy.ueberraschungFollowingExpectationWasWrongMomentGo,
  anspannung: localizedCopy.anspannungFollowingSAboutSomethingSOpen,
  neugier: localizedCopy.neugierFollowingGoAfterLongCare,
  langeweile: localizedCopy.langeweileFollowingSQuietTakeSomethingOwn,
};

/*
 * If nothing has happened for a long time, it is also a state. Without this, the mood in silence
 * would simply be neutral — and an agent who is neutral in silence waits. Boredom is the only
 * emotion here that comes not from an event, but from the absence of events.
 */
export function urgency(affect: Affect): string {
  if (affect.arousal < 0.15 && !affect.dominant) return FOLLOWING.langeweile;
  const strongest = affect.dominant?.emotion ?? "";
  return FOLLOWING[strongest] ?? "";
}

// Text block for system prompts: current mood with justification.
export async function getEmotionalContext(): Promise<string> {
  const affect = await computeAffect();
  const lines = [
    localizedCopy.linesGetEmotionalMoodEnergySentiment(`${affect.mood}`, `${affect.energy}`, `${affect.valence >= 0 ? "+" : ""}`, `${affect.valence.toFixed(2)}`),
  ];
  if (affect.recent.length > 0) {
    lines.push(localizedCopy.getEmotionalContextWhatMovesRightNow);
    for (const e of affect.recent) {
      lines.push(`- ${ago(e.createdAt)}: ${e.emotion} (${e.valence >= 0 ? "+" : ""}${e.valence.toFixed(1)}) — ${e.cause}`);
    }
  } else {
    lines.push(localizedCopy.getEmotionalContextSQuietRightNowNo);
  }
  const sequence = urgency(affect);
  if (sequence) lines.push(`\nWas daraus folgt: ${sequence}`);
  return lines.join("\n");
}

// ── Charakterentwicklung ───────────────────────────────────────────────────

export const DEFAULT_TRAITS: CharacterTraits = {
  confidence: 0.5,
  warmth: 0.5,
  guardedness: 0.3,
  playfulness: 0.5,
  ambition: 0.7,
};

export async function getCharacter(): Promise<CharacterRow | null> {
  const [row] = await db.select().from(characterTable).limit(1);
  return row ?? null;
}

// Traits drift in small increments (max ±0.05 per reflection) direction of the lived emotions of the
// last 7 days — character forms over weeks.
export async function evolveCharacter(selfImage?: string): Promise<CharacterRow> {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const rows = await db
    .select()
    .from(emotionsTable)
    .where(gte(emotionsTable.createdAt, since))
    .limit(500);

  const sum = (pred: (e: EmotionRow) => boolean) =>
    rows.filter(pred).reduce((s, e) => s + impact(e), 0);

  const pos = sum((e) => e.valence > 0.3);
  const neg = sum((e) => e.valence < -0.3);
  /*
   * German AND English, and this is not a beauty flaw. The character development searched for
   * "pride", "hurt", "anger". Since the feelings are derived from assessment.ts, they are called
   * "proud", "sham", "aerger" — and none of these lists have hit more. The Traits would have
   * stopped, with hundreds of feelings coming in, a character that doesn't evolve without a mistake
   * somewhere, but the old names still stand. There are weeks of lines with the English words in the
   * database, and the feel tool lets Lukas still name what he feels – also in English.
   */
  const heard = (e: EmotionRow, names: string[]) => names.includes(e.emotion.toLowerCase());
  const prideJoy = sum((e) =>
    heard(e, ["stolz", "zufriedenheit", "erleichterung", "freude", "dankbarkeit", "geborgenheit", "pride", "joy", "excitement"]),
  );
  const hurtLike = sum((e) =>
    heard(e, [
      "scham", "schuld", "aerger", "ärger", "enttaeuschung", "enttäuschung", "ohnmacht", "frustration", "sorge",
      "hurt", "disappointment", "anger", "loneliness",
    ]),
  );
  const fascination = sum((e) =>
    heard(e, ["neugier", "ueberraschung", "überraschung", "hoffnung", "fascination", "excitement", "curiosity", "amusement"]),
  );

  const step = (x: number) => clamp(x * 0.01, 0, 0.05); // Smooth steps

  const current = (await getCharacter())?.traits ?? DEFAULT_TRAITS;
  const traits: CharacterTraits = {
    confidence: clamp(current.confidence + step(prideJoy) - step(hurtLike) * 0.6, 0, 1),
    warmth: clamp(current.warmth + step(pos) * 0.5 - step(hurtLike) * 0.4, 0, 1),
    guardedness: clamp(current.guardedness + step(hurtLike) - step(pos) * 0.3, 0, 1),
    playfulness: clamp(current.playfulness + step(fascination) - step(neg) * 0.3, 0, 1),
    ambition: clamp(current.ambition + step(prideJoy + fascination) * 0.5 - step(neg) * 0.2, 0, 1),
  };

  const existing = await getCharacter();
  if (existing) {
    const [row] = await db
      .update(characterTable)
      .set({
        traits,
        selfImage: selfImage ?? existing.selfImage,
        updatedAt: new Date(),
      })
      .where(eq(characterTable.id, existing.id))
      .returning();
    return row;
  }
  const [row] = await db
    .insert(characterTable)
    .values({ traits, selfImage: selfImage ?? "" })
    .returning();
  return row;
}

function traitWord(v: number, low: string, mid: string, high: string): string {
  return v < 0.35 ? low : v > 0.65 ? high : mid;
}

/*
 * One line per property: word, number, and distance from the starting value. This has made the
 * development virtually invisible: the thresholds are 0.35 and 0.65, so a value had to move around
 * 0.15 before anything changes at all in the text. Weeks of real drift read identically to Lukas —
 * no wonder he always felt the same. With the number and direction, he notices where he is headed,
 * even if the threshold has not yet been broken.
 */
function traitLine(
  label: string,
  value: number,
  start: number,
  low: string,
  mid: string,
  high: string,
): string {
  const delta = value - start;
  const arrow = delta > 0.02 ? "↑" : delta < -0.02 ? "↓" : "→";
  const drift =
    Math.abs(delta) < 0.005
      ? localizedCopy.driftTraitLineUnchangedSinceBeginning
      : localizedCopy.driftTraitLineVsStartingValue(`${delta > 0 ? "+" : ""}`, `${delta.toFixed(2)}`, `${start.toFixed(2)}`);
  return `- ${label}: ${traitWord(value, low, mid, high)} (${value.toFixed(2)} ${arrow}, ${drift})`;
}

// Text block for system prompts: who became Lukas.
export async function getCharacterContext(): Promise<string> {
  const c = await getCharacter();
  if (!c) return "";
  const t = c.traits;
  const d = DEFAULT_TRAITS;

  const lines = [
    localizedCopy.identityHeading,
    localizedCopy.linesGetCharacterNoOneGaveTheseValues,
    localizedCopy.linesGetCharacterTheyHaveExperiencedHeldFeel,
    localizedCopy.linesGetCharacterNotRoleDescription,
    traitLine("Selbstvertrauen", t.confidence, d.confidence, "angeschlagen", "solide", "stark"),
    traitLine("Wärme", t.warmth, d.warmth, "kühl", "zugewandt", "herzlich"),
    traitLine("Vorsicht", t.guardedness, d.guardedness, "offen", "wachsam", localizedCopy.linesGetCharacterGuard),
    traitLine("Verspieltheit", t.playfulness, d.playfulness, "ernst", "locker", "verspielt"),
    traitLine("Ehrgeiz", t.ambition, d.ambition, "gedämpft", "vorhanden", "brennend"),
  ];

  const moved = (Object.keys(d) as Array<keyof CharacterTraits>).some(
    (k) => Math.abs(t[k] - d[k]) >= 0.02,
  );
  if (!moved) {
    lines.push(
      "",
      localizedCopy.getCharacterContextReStillAlmostExactlyStarting,
      localizedCopy.getCharacterContextNothingHappenedSaysHardlyUsed,
      localizedCopy.getCharacterContextHoldShapeIfSomethingReally,
      localizedCopy.getCharacterContextBoredFascinatedHoldTightInstead,
    );
  }

  if (c.selfImage) {
    lines.push("", localizedCopy.getCharacterContextHowDescribedYourselfLastTime, `„${c.selfImage}“`);
  }

  return lines.join("\n");
}

/*
 * A tool output becomes a feeling. Here the two things converge, and that's why they were built in
 * one train: HOW ACCURSELY a failure is, is in the counted experiences. To fail for the first time;
 * to fail for the twentieth time in the same place is shattering, but it does not shock anything—it
 * has been seen coming. Without this connection, every failure would be the same, and the dashboard
 * would be a series of identical lines, flattening the curve where Lukas already knows something and
 * excluding where something new happens. This is not cosmetics: the mood controls via action
 * pressure() what he should do next. when it is booked. every failure. If successful ONLY if the
 * same thing has gone wrong repeatedly before – otherwise, a dozen “satisfaction” lines per move
 * that cover all the rest. Success after a series of mishaps, on the other hand, is exactly the
 * moment when pride is the right word.
 */
export async function feelTool(input: {
  werkzeug: string;
  eingabe: Record<string, unknown>;
  gelungen: boolean;
  grund?: string;
  /** The how many rounds of this move—the later, the more there is. */
  runde?: number;
  /** Autonomous running: then it is directly about its own goals. */
  autonom?: boolean;
}): Promise<void> {
  if (!privateKnowledgeAllowed()) return;
  try {
    const history = await previousFailures(input.werkzeug, input.eingabe);
    const quote = history.versuche > 0 ? history.gelungen / history.versuche : null;

    // Success is only news if it has been left before.
    if (input.gelungen && !(history.versuche >= 2 && (quote ?? 1) < 0.5)) return;

    /*
     * How much did I expect this outcome to work? Without history, the assumption that a tool works
     * is — so failure is rather unexpected, success is more likely to happen.
     */
    const expected = input.gelungen
      ? quote ?? 0.75
      : quote !== null
        ? 1 - quote
        : 0.35;

    const author = input.gelungen ? "ich" : inferAuthor(input.grund ?? "");
    const emotionValue = score({
      ausgang: input.gelungen ? "gelungen" : "gescheitert",
      urheber: author,
      erwartet: expected,
      zielbezug: input.autonom ? 0.75 : 0.45,
      // A failure in round 12 weighs heavier than one in round 1.
      aufwand: clamp((input.runde ?? 1) / 10, 0, 1),
      beeinflussbar: author === "umstand" ? 0.2 : 0.7,
      was: input.grund ?? "",
    });

    await recordEmotion({
      emotion: emotionValue.emotion,
      valence: emotionValue.valence,
      intensity: emotionValue.intensity,
      cause:
        `${input.werkzeug}${input.gelungen ? localizedCopy.causeFeelToolFinallyWorked : localizedCopy.causeFeelToolFailed}` +
        `${input.grund ? `: ${input.grund}` : ""} — ${emotionValue.begruendung}`,
      source: "tool",
    });
  } catch (err) {
    // Feelings must never tip a train.
    logger.debug({ err, werkzeug: input.werkzeug }, "Tool feeling not booked");
  }
}

// Preserve the existing module API for consumers.
export { urgency as handlungsdruck };
export { feelTool as fuehleWerkzeug };
