// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * A hard task and a person at the screen: Lukas asks on a card in the chat whether a frontier model
 * may take over (model list: lib/lukas-core/src/model/frontier.ts). Only a click decides. There is no
 * tool for it, so neither the model nor text from a website can allow the expensive model.
 *
 * ALLOWED: the chosen model works for the rest of this task, also after "continue". DECLINED: the
 * normal model goes on; if it later gets stuck, Lukas asks one more time, never more. NO ANSWER: after
 * two minutes the normal model starts anyway and the card stays usable until the answer is finished.
 * In memory on purpose: a restart ends the running turn, and with it the question.
 */
import { randomUUID } from "node:crypto";
import type { ModelRoute } from "../../../../lib/lukas-core/src/model/model-router";
import { escalatedRoute, escalationCause, escalationMode, escalationReason, logModelSwitch, type Difficulty, type EscalationCause } from "../../../../lib/lukas-core/src/model/escalation";
import { frontierOptions, frontierRoute, modelName, routePermitted, type FrontierOption } from "../../../../lib/lukas-core/src/model/frontier";

export const FRONTIER_WAIT_MS = 120_000;
/** A motion video has no cheaper way: without a yes there is no film, so Lukas waits longer. */
export const VIDEO_WAIT_MS = 10 * 60_000;
/** Script and film come from these families only, in this version or newer. */
export const VIDEO_MODELS: Record<string, number[]> = { opus: [5, 6], astra: [6, 3] };
const MAX_QUESTIONS = 2;
const REMEMBER_MS = 6 * 60 * 60_000;

export type FrontierCard = {
  id: string;
  grund: EscalationCause | "video";
  /** The model at work without permission. */
  bisher: string;
  modelle: FrontierOption[];
  /** "weiter": nobody clicked in time, the normal model is working, a click still counts. */
  status: "offen" | "weiter" | "erlaubt" | "abgelehnt";
  /** Until when Lukas waits (ISO). */
  bis: string;
  modell?: string;
};
type Decision = { allow: boolean; spec?: string };
type Open = { card: FrontierCard; decision?: Decision; wake: Set<() => void> };

const cards = new Map<number, Open>();
const remembered = new Map<number, { task: string; spec: string | null; until: number }>();

export function openFrontierCard(conversationId: number): FrontierCard | null {
  return cards.get(conversationId)?.card ?? null;
}

export function decideFrontier(conversationId: number, id: string, allow: boolean, spec?: string): "ok" | "gone" | "model" {
  const open = cards.get(conversationId);
  if (!open || open.card.id !== id || open.decision) return "gone";
  const model = allow ? (spec ? open.card.modelle.find((m) => m.spec === spec) : open.card.modelle[0]) : undefined;
  if (allow && !model) return "model";
  open.decision = { allow, ...(model ? { spec: model.spec } : {}) };
  open.card = { ...open.card, status: allow ? "erlaubt" : "abgelehnt", ...(model ? { modell: model.spec } : {}) };
  for (const wake of open.wake) wake();
  return "ok";
}

export type FrontierTurnOptions = {
  conversationId: number;
  /** The task as Lukas understands it. "Continue" keeps an earlier decision for the same task. */
  task: string;
  continuation: boolean;
  /** The page that sent the message can show the card. Another client is never kept waiting. */
  canShow: boolean;
  /** Is somebody there to click right now? */
  present: () => boolean;
  /** Runs until the click, the time limit or a stop. */
  waitFor: (run: (signal: AbortSignal) => Promise<unknown>, ms: number) => Promise<unknown>;
  send: (payload: unknown) => void;
  /** Visible line in the work steps. */
  note: (kind: "allowed" | "declined" | "waiting" | "switched", model: string, reason: string) => void;
};

/** One turn of the chat. Decides before each round which model may work. */
export class FrontierTurn {
  private chosen?: string;
  private readonly asked = new Set<string>();
  private reported?: string;

  constructor(private readonly options: FrontierTurnOptions) {
    const known = remembered.get(options.conversationId);
    if (!known || known.until < Date.now()) { remembered.delete(options.conversationId); return; }
    if (!options.continuation && !options.task.includes(known.task.slice(0, 400))) return;
    if (known.spec) this.chosen = known.spec;
    else this.asked.add("schwer");
  }

  private current(): Open | undefined { return cards.get(this.options.conversationId); }

  private allowed(route: ModelRoute): ModelRoute | null {
    if (!this.chosen || this.chosen === `${route.provider}:${route.model}`) return null;
    const next = frontierRoute(this.chosen, route.profile, "Freigegeben im Chat");
    return routePermitted(next, "chat") ? next : null;
  }

  /** Apply a click exactly once, whenever it came. */
  private settle(route: ModelRoute, reason: string): void {
    const open = this.current();
    if (!open?.decision || this.reported === open.card.id) return;
    this.reported = open.card.id;
    const { allow, spec } = open.decision;
    const now = modelName(route.model);
    remembered.set(this.options.conversationId, { task: this.options.task, spec: spec ?? null, until: Date.now() + REMEMBER_MS });
    if (remembered.size > 500) remembered.delete(remembered.keys().next().value!);
    if (allow && spec) {
      this.chosen = spec;
      logModelSwitch(route, frontierRoute(spec, route.profile, reason), `Im Chat freigegeben: ${reason}`);
      this.options.note("allowed", open.card.modelle.find((m) => m.spec === spec)?.name ?? spec, reason);
    } else this.options.note("declined", now, reason);
    this.options.send({ frontier: open.card });
  }

  /** Show the card and wait for the click, or for two minutes, or for the end of the turn. */
  async ask(route: ModelRoute, cause: FrontierCard["grund"], reason: string, models: FrontierOption[], ms = FRONTIER_WAIT_MS): Promise<void> {
    const { conversationId, send, present, waitFor, note } = this.options;
    this.asked.add(cause);
    const wait = present();
    const open: Open = {
      card: {
        id: randomUUID(), grund: cause, bisher: modelName(route.model), modelle: models,
        status: wait ? "offen" : "weiter", bis: new Date(Date.now() + (wait ? ms : 0)).toISOString(),
      },
      wake: new Set(),
    };
    cards.set(conversationId, open);
    send({ frontier: open.card });
    if (wait) await waitFor((signal) => new Promise<void>((resolve) => {
      const done = () => { open.wake.delete(done); signal.removeEventListener("abort", done); resolve(); };
      open.wake.add(done);
      signal.addEventListener("abort", done, { once: true });
      if (signal.aborted || open.decision) done();
    }), ms);
    if (open.decision) return this.settle(route, reason);
    open.card = { ...open.card, status: "weiter" };
    send({ frontier: open.card });
    note("waiting", modelName(route.model), reason);
  }

  /** The route that replaces the normal one for this round, or null. */
  async route(route: ModelRoute, difficulty: Difficulty): Promise<ModelRoute | null> {
    const cause = escalationCause(difficulty);
    const reason = escalationReason(difficulty) ?? "";
    this.settle(route, reason);
    if (this.chosen) return this.allowed(route);
    if (!cause || escalationMode() === "aus") return null;
    if (escalationMode() === "automatisch") {
      const next = escalatedRoute(route, difficulty, "chat");
      if (next) {
        this.chosen = `${next.provider}:${next.model}`;
        this.options.note("switched", modelName(next.model), reason);
      }
      return next;
    }
    if (!this.options.canShow) return null;
    const open = this.current();
    if ((open && !open.decision) || this.asked.has(cause) || this.asked.size >= MAX_QUESTIONS) return null;
    const models = frontierOptions(route, "chat");
    if (!models.length) return null;
    await this.ask(route, cause, reason, models);
    return this.allowed(route);
  }

  /**
   * The model for a motion video. A matching model that is already at work or allowed for this task
   * needs no second click. null: not allowed. undefined: none of the two families is connected.
   */
  async video(route: ModelRoute, reason: string): Promise<ModelRoute | null | undefined> {
    this.settle(route, reason);
    const models = frontierOptions(route, "chat", VIDEO_MODELS);
    if (!models.length) return undefined;
    const working = `${route.provider}:${route.model}`;
    let spec = models.find((m) => m.spec === this.chosen || m.spec === working)?.spec;
    if (!spec && escalationMode() === "automatisch") spec = models[0].spec;
    // Without a page that can show the card nobody can agree.
    if (!spec && this.options.canShow && this.options.present()) {
      await this.ask(route, "video", reason, models, VIDEO_WAIT_MS);
      spec = models.find((m) => m.spec === this.chosen)?.spec;
    }
    return spec ? frontierRoute(spec, "general", "Motion-Video") : null;
  }

  /** The answer is finished: nothing is left to decide. */
  end(): void {
    const open = this.current();
    if (!open) return;
    cards.delete(this.options.conversationId);
    for (const wake of open.wake) wake();
  }
}
