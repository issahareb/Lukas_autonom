// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Learn from what actually happened. What was there before. A closed loop — but only for Moltbook:
 * recordAction writes an action with strategy, recordActionOutcome checks if a response came,
 * evaluateStrategies calculates success rates, and the Moltbook worker reads it back next time. This
 * is real learning: action, measurement of outcome, change of behavior. WHAT HAS HAPPENED.
 * Everything else. There are exactly four types of action (comment, post, reply, upvote), and the
 * concept of success is response rate and engagement. Lukas clicks through pages, executes commands,
 * searches, reads repositories, read code — and never see if it worked, and the next time he tries
 * the same thing again, which is here, the same loop, just in general. Three rules that distinguish
 * them from a notebook: 1.She KOSTS NOTHING. No model call. The output of a tool starts to fall
 * anyway; it just doesn't get thrown away. A lesson that a model has to think about is first deleted
 * when saving — and then it learns nothing again. 2 THEY CAN DO NOT THINK ANYTHING. What's happened
 * is stored: Tool, context, successful yes/no, first line of error. No interpretation that will be
 * read later as fact. 3.SHE MUST AMEND something. An experience that is only in a table is not
 * learning. Therefore, the result goes back to the system prompt — and only where it changes (see
 * teachtext()). WHAT THE CONTEXT IS. "browser_do failed three times" does not help anyone.
 * "blowser_Do on higgsfield.ai failed three times, always on 'button not found'" is an experience
 * from which something follows. The context therefore comes from the arguments: domain, repository,
 * the first word of a command.
 */
import { db } from "@workspace/db";
import { erfahrungenTable, type Erfahrung } from "@workspace/db";
import { and, desc, eq, gte, ne } from "drizzle-orm";
import { logger } from "./logger";

/*
 * What was being worked on? Deliberately rough. A URL with path and parameters would be a separate
 * key for each page — then there are never two experiences on the same thing and thus never a
 * teaching. The domain is the level at which something repeats itself: the same page behaves
 * tomorrow as today.
 */
export function kontextAus(werkzeug: string, eingabe: Record<string, unknown>): string {
  const domain = (wert: unknown): string => {
    if (typeof wert !== "string") return "";
    try {
      return new URL(wert).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  };

  if (werkzeug === "browser_do") return String(eingabe.sitzung ?? "").slice(0, 60);
  if (werkzeug === "browse_page" || werkzeug === "fetch_url") return domain(eingabe.url);
  if (werkzeug.startsWith("github_")) return String(eingabe.repo ?? eingabe.owner ?? "").slice(0, 60);
  if (werkzeug === "execute_command" || werkzeug === "execute_on_host") {
    // Only the program, not the arguments: "npm" is repeated, "npM run build --workspace=x" is not.
    return String(eingabe.command ?? "").trim().split(/\s+/)[0]?.slice(0, 40) ?? "";
  }
  if (werkzeug === "send_sms" || werkzeug === "ruf_an") return "";
  if (werkzeug === "email_send") return domain(`mailto://${String(eingabe.to ?? "")}`) || "";
  if (werkzeug.startsWith("mcp__")) {
    const rest = werkzeug.slice("mcp__".length);
    const sep = rest.indexOf("__");
    return sep > 0 ? rest.slice(0, sep) : "";
  }
  return "";
}

/*
 * Is this tool result a failure? Tense, because a tool can do both: throw (then it's clear) OR
 * return a text that says the failure. "The page couldn't be used: ..." is a normal backup — and yet
 * a failure. Without this second case, the success rate would be consistently at 100%, and nothing
 * would be learned. Consciously conservative: in doubt, it is considered successful. A false
 * "failed" would be worse than a missed one — it would dissuade Lukas from something that works.
 */
import { istMisserfolg } from "./werkzeug-ergebnis";
export { istMisserfolg } from "./werkzeug-ergebnis";

/** The first line of reason — more fits into no teaching. */
function grundAus(ergebnis: string): string {
  return ergebnis.trim().split("\n")[0]?.slice(0, 200) ?? "";
}

/**
 * If you call for EVERY tool call and therefore never throw: a mistake in learning must not tip the
 * train.
 */
export async function merkeErfahrung(input: {
  werkzeug: string;
  eingabe: Record<string, unknown>;
  ergebnis: string;
  gelungen?: boolean;
  conversationId?: number;
  episodeId?: number;
}): Promise<void> {
  try {
    const gelungen = input.gelungen ?? !istMisserfolg(input.ergebnis);
    await db.insert(erfahrungenTable).values({
      werkzeug: input.werkzeug.slice(0, 80),
      kontext: kontextAus(input.werkzeug, input.eingabe),
      gelungen,
      grund: gelungen ? "" : grundAus(input.ergebnis),
      conversationId: input.conversationId ?? null,
      episodeId: input.episodeId ?? null,
    });
  } catch (err) {
    logger.debug({ err, werkzeug: input.werkzeug }, "Experience not taken");
  }
}

export type Lehre = {
  werkzeug: string;
  kontext: string;
  versuche: number;
  gelungen: number;
  quote: number;
  haeufigsterGrund: string;
};

/*
 * When is something a lesson? Not after the first failure. Once it fails means it may have been a
 * bad moment. From three attempts on the same thing, a pattern begins, and only then is it worth
 * spending the space in the prompt. And only if the quota is really bad. What works mostly doesn't
 * need to be told to anyone — it would be noise that grubs the real warnings.
 */
const MINDESTVERSUCHE = 3;
const SCHLECHTE_QUOTE = 0.5;
const FENSTER_TAGE = 30;

/**
 * What Lukas knows about his own experiments — aggregated, not told. Only failure comes back. A list
 * of what works would be long in the prompt: he realizes for himself that something works when it
 * works.
 */
/*
 * The count happens in TypeScript, not SQL. With GROUP BY, HAVING and mode() within group, this
 * would be one line less and much faster – but also no longer testable: a dummy can not execute a
 * Postgres unit, and exactly what Lukas experiences about himself is based on this calculation. With
 * a few thousand lines a month, the difference is not measurable anyway; the upper limit caps it.
 */
const HOECHSTENS_ZEILEN = 4000;

function fasseZusammen(zeilen: Array<Pick<Erfahrung, "werkzeug" | "kontext" | "gelungen" | "grund">>): Lehre[] {
  const nach = new Map<string, { werkzeug: string; kontext: string; versuche: number; gelungen: number; gruende: Map<string, number> }>();

  for (const z of zeilen) {
    const schluessel = `${z.werkzeug}\u0000${z.kontext}`;
    const eintrag = nach.get(schluessel) ?? {
      werkzeug: z.werkzeug,
      kontext: z.kontext,
      versuche: 0,
      gelungen: 0,
      gruende: new Map<string, number>(),
    };
    eintrag.versuche++;
    if (z.gelungen) eintrag.gelungen++;
    else if (z.grund) eintrag.gruende.set(z.grund, (eintrag.gruende.get(z.grund) ?? 0) + 1);
    nach.set(schluessel, eintrag);
  }

  return [...nach.values()].map((e) => {
    let haeufigsterGrund = "";
    let hoechste = 0;
    for (const [grund, anzahl] of e.gruende) {
      if (anzahl > hoechste) {
        hoechste = anzahl;
        haeufigsterGrund = grund;
      }
    }
    return {
      werkzeug: e.werkzeug,
      kontext: e.kontext,
      versuche: e.versuche,
      gelungen: e.gelungen,
      quote: e.versuche > 0 ? e.gelungen / e.versuche : 1,
      haeufigsterGrund,
    };
  });
}

/**
 * What Lukas knows about his own experiments — aggregated, not told. Only failure comes back. A list
 * of what works would be long in the prompt: he realizes for himself that something works when it
 * works.
 */
export async function schlechteLehren(grenze = 8): Promise<Lehre[]> {
  const seit = new Date(Date.now() - FENSTER_TAGE * 24 * 3600 * 1000);
  const zeilen = await db
    .select({
      werkzeug: erfahrungenTable.werkzeug,
      kontext: erfahrungenTable.kontext,
      gelungen: erfahrungenTable.gelungen,
      grund: erfahrungenTable.grund,
    })
    .from(erfahrungenTable)
    .where(and(gte(erfahrungenTable.createdAt, seit), ne(erfahrungenTable.werkzeug, BEWERTUNG)))
    .limit(HOECHSTENS_ZEILEN);

  return fasseZusammen(zeilen)
    .filter((l) => l.versuche >= MINDESTVERSUCHE && l.quote < SCHLECHTE_QUOTE)
    .sort((a, b) => a.quote - b.quote || b.versuche - a.versuche)
    .slice(0, grenze);
}

/**
 * The block for the system prompt. Formulated for what it is: a count, not a prohibition. Luke is to
 * conclude from this, disobey — a "you must not" would be a limit, and limits belong in policy.ts,
 * not in a learning note.
 */
export async function lehrenText(): Promise<string> {
  const [werkzeuge, korrekturen] = await Promise.all([
    werkzeugLehrenText(),
    betreiberKorrekturenText().catch(() => ""),
  ]);
  return [korrekturen, werkzeuge].filter(Boolean).join("\n\n");
}

/*
 * Operator evaluations — the only signal that doesn't come from Lukas himself. Tool experience tells
 * if something technically worked out. Only Operator knows if the answer was good. A thumb down with
 * a sentence ("too long", "I didn't ask," "price was wrong") is the most accurate correction there
 * is - and it was lost so far as the conversation ended. Filed in the same table as tool experiences
 * (tool "response") so that no migration is necessary.
 */
export const BEWERTUNG = "antwort";

export async function merkeBewertung(input: {
  conversationId: number;
  messageId: number;
  gut: boolean;
  notiz?: string;
}): Promise<void> {
  await db.insert(erfahrungenTable).values({
    werkzeug: BEWERTUNG,
    kontext: `nachricht:${input.messageId}`,
    gelungen: input.gut,
    grund: (input.notiz ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    conversationId: input.conversationId,
  });
}

export async function betreiberKorrekturenText(grenze = 6): Promise<string> {
  const seit = new Date(Date.now() - 60 * 24 * 3600 * 1000);
  const zeilen = await db
    .select({ grund: erfahrungenTable.grund, createdAt: erfahrungenTable.createdAt })
    .from(erfahrungenTable)
    .where(and(eq(erfahrungenTable.werkzeug, BEWERTUNG), eq(erfahrungenTable.gelungen, false), ne(erfahrungenTable.grund, ""), gte(erfahrungenTable.createdAt, seit)))
    .orderBy(desc(erfahrungenTable.createdAt))
    .limit(grenze);
  if (zeilen.length === 0) return "";
  return (
    "{{BETREIBER_GROSS}}S KORREKTUREN AN DEINEN LETZTEN ANTWORTEN (er hat sie mit Daumen runter markiert):\n" +
    zeilen.map((z) => `- ${z.createdAt.toISOString().slice(0, 10)}: ${z.grund}`).join("\n") +
    "\nNimm das ernst: es ist sein direktes Urteil über deine Antworten, nicht eine Vermutung."
  );
}

async function werkzeugLehrenText(): Promise<string> {
  const lehren = await schlechteLehren();
  if (lehren.length === 0) return "";

  const zeilen = lehren.map((l) => {
    const wo = l.kontext ? ` bei ${l.kontext}` : "";
    const woran = l.haeufigsterGrund ? ` — meist: ${l.haeufigsterGrund}` : "";
    return `- ${l.werkzeug}${wo}: ${l.gelungen} von ${l.versuche} Versuchen gelungen${woran}`;
  });

  return (
    `WAS BEI DIR ZULETZT NICHT FUNKTIONIERT HAT (aus deinen eigenen Versuchen der letzten ${FENSTER_TAGE} Tage):\n` +
    zeilen.join("\n") +
    `\n\nDas ist eine Zählung, kein Verbot. Wenn du eines davon wieder vorhast: nimm einen anderen Weg, ` +
    `oder ändere vorher genau das, woran es lag. Dasselbe ein viertes Mal identisch zu versuchen, ` +
    `hat bisher nichts gebracht.`
  );
}

/** How many times has this gone wrong? For the hint on the train. */
export async function bisherGescheitert(
  werkzeug: string,
  eingabe: Record<string, unknown>,
): Promise<{ versuche: number; gelungen: number; grund: string }> {
  const kontext = kontextAus(werkzeug, eingabe);
  const seit = new Date(Date.now() - FENSTER_TAGE * 24 * 3600 * 1000);
  const zeilen = await db
    .select({
      werkzeug: erfahrungenTable.werkzeug,
      kontext: erfahrungenTable.kontext,
      gelungen: erfahrungenTable.gelungen,
      grund: erfahrungenTable.grund,
    })
    .from(erfahrungenTable)
    .where(
      and(
        eq(erfahrungenTable.werkzeug, werkzeug),
        eq(erfahrungenTable.kontext, kontext),
        gte(erfahrungenTable.createdAt, seit),
      ),
    )
    .limit(HOECHSTENS_ZEILEN);

  const [lehre] = fasseZusammen(zeilen);
  return lehre
    ? { versuche: lehre.versuche, gelungen: lehre.gelungen, grund: lehre.haeufigsterGrund }
    : { versuche: 0, gelungen: 0, grund: "" };
}

/** For the dashboard and read_diagnostics: the last experiences in the raw state. */
export async function letzteErfahrungen(grenze = 50): Promise<Erfahrung[]> {
  return db
    .select()
    .from(erfahrungenTable)
    .orderBy(desc(erfahrungenTable.createdAt))
    .limit(grenze);
}
