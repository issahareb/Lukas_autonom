// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Messages written while Lukas is working. They wait here, go out one after another as soon as he is
 * done, or right into the running turn. A message leaves the list only when the server has it.
 */
export type Waiting = {
  key: string;
  text: string;
  /** The newest message of the conversation when this one was written. */
  after: number;
  priority?: boolean;
  /** waiting: goes out by itself. held: only after a click. adding: handed to the running turn. sending: on its way as a message of its own. */
  state: "waiting" | "held" | "adding" | "sending";
};
type Saved = { id: number; role: string; content: string };

const place = (chat: number) => `lukas_waiting_${chat}`;
const known = new Map<number, Waiting[]>();
const listeners = new Set<() => void>();
const NONE: Waiting[] = [];
const valid = (item: Partial<Waiting> | null): item is Waiting => typeof item?.key === "string" && typeof item.text === "string" && !!item.text &&
  Number.isSafeInteger(item.after) && ["waiting", "held", "adding", "sending"].includes(item.state ?? "");

export function waitingFor(chat: number | null): Waiting[] {
  if (!chat) return NONE;
  const list = known.get(chat);
  if (list) return list;
  let stored: Waiting[] = NONE;
  try { const value: unknown = JSON.parse(sessionStorage.getItem(place(chat)) ?? "[]"); if (Array.isArray(value)) stored = value.filter(valid); } catch { /* A damaged list must not stop the chat. */ }
  known.set(chat, stored);
  return stored;
}
function change(chat: number, edit: (list: Waiting[]) => Waiting[]) {
  const next = edit(waitingFor(chat));
  known.set(chat, next);
  try { if (next.length) sessionStorage.setItem(place(chat), JSON.stringify(next)); else sessionStorage.removeItem(place(chat)); } catch { /* Then it lasts as long as this page. */ }
  listeners.forEach(tell => tell());
}
export function wait(chat: number, text: string, after: number, priority = false): Waiting {
  const item: Waiting = { key: crypto.randomUUID(), text: text.trim(), after, state: "waiting", ...(priority ? { priority } : {}) };
  change(chat, list => {
    const place = priority ? list.findIndex(entry => entry.state === "waiting" && !entry.priority) : -1;
    return place < 0 ? [...list, item] : [...list.slice(0, place), item, ...list.slice(place)];
  });
  return item;
}
export const dropWaiting = (chat: number, key: string) => change(chat, list => list.filter(item => item.key !== key));
export const markWaiting = (chat: number, key: string, state: Waiting["state"]) => change(chat, list => list.map(item => item.key === key ? { ...item, state } : item));
/** Not handed over after all. By now it may already be on its way as a message of its own. */
export const takeBack = (chat: number, key: string) => change(chat, list => list.map(item => item.key === key && item.state === "adding" ? { ...item, state: "waiting" } : item));
/** After a stop nothing goes out by itself any more. What was already handed over is looked up once more. */
export const holdWaiting = (chat: number) => {
  if (waitingFor(chat).length) change(chat, list => list.map(item => item.state === "waiting" ? { ...item, state: "held" } : item.state === "adding" ? { ...item, state: "sending" } : item));
};

/** What reached the server is gone from the list. Once the turn is over, the rest waits again. */
export function settle(list: Waiting[], messages: Saved[], over: boolean): Waiting[] {
  if (!list.some(item => item.state === "adding" || item.state === "sending")) return list;
  const free = messages.filter(message => message.role === "user");
  const next = list.flatMap((item): Waiting[] => {
    if (item.state !== "adding" && item.state !== "sending") return [item];
    const found = free.findIndex(message => message.id > item.after && message.content.trim() === item.text);
    if (found >= 0) { free.splice(found, 1); return []; }
    return [over ? { ...item, state: item.state === "adding" ? "waiting" : "held" } : item];
  });
  return over || next.length < list.length ? next : list;
}

const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
/** For tests: forget everything that is not stored. */
export const forgetWaiting = () => known.clear();

export function useWaiting({ chat, idle, ready, messages, send }: {
  chat: number | null;
  /** Nobody is working and the newest messages are here. */
  idle: boolean;
  /** Something may go out by itself, so no open question or approval comes first. */
  ready: boolean;
  messages: Saved[];
  send: (text: string) => Promise<boolean>;
}): Waiting[] {
  const list = useSyncExternalStore(subscribe, () => waitingFor(chat), () => NONE);
  const latest = useRef(send);
  useEffect(() => { latest.current = send; });
  useEffect(() => {
    if (!chat) return;
    const settled = settle(waitingFor(chat), messages, idle);
    if (settled !== waitingFor(chat)) return change(chat, () => settled);
    const next = settled[0];
    if (!idle || !ready || next?.state !== "waiting") return;
    void sendWaiting(chat, next, latest.current);
  }, [chat, idle, ready, messages, list]);
  return list;
}

/** As a message of its own. It stays in the list until the server has it. */
export async function sendWaiting(chat: number, item: Waiting, send: (text: string) => Promise<boolean>) {
  markWaiting(chat, item.key, "sending");
  if (await send(item.text)) dropWaiting(chat, item.key);
}
