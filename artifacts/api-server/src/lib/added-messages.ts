// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { parseDayCommand } from "./day-briefing";
import { parseGoalCommand } from "./goal-command";

/**
 * Messages the person adds while Lukas is still working. The running turn takes them between two
 * steps. What it does not take stays with the client, which sends it as the next message: nothing is
 * kept here beyond the turn, so nothing can be lost or answered twice.
 */
export type AddedMessage = { key: string; content: string; priority?: boolean };
const MOST = 5;
const LONGEST = 20_000;
type Inbox = { key?: string; waiting: AddedMessage[]; seen: Set<string> };
const turns = new Map<number, Inbox>();
export function correctionPending(conversation: number) {
  return turns.get(conversation)?.waiting.some(item => item.priority) ?? false;
}

/** The turn takes additions until the returned function is called. */
export function openForAdditions(conversation: number, key?: string): () => void {
  const waiting: Inbox = { key, waiting: [], seen: new Set() };
  turns.set(conversation, waiting);
  return () => { if (turns.get(conversation) === waiting) turns.delete(conversation); };
}

/** False when nobody works on it any more, or when the text is a command of its own. */
export function addMessage(conversation: number, { key, content, priority }: AddedMessage, target?: string): boolean {
  const inbox = turns.get(conversation);
  if (!inbox || (priority && (!target || target !== inbox.key))) return false;
  const { waiting, seen } = inbox;
  if (!waiting || !content.trim() || content.length > LONGEST) return false;
  // A repeated request after a lost connection adds nothing.
  if (seen.has(key)) return true;
  if (waiting.length >= MOST || parseDayCommand(content) || parseGoalCommand(content)) return false;
  seen.add(key);
  waiting.push({ key, content, ...(priority ? { priority: true } : {}) });
  return true;
}

/** Everything that has arrived since the last step, in order. */
export const takeAdded = (conversation: number): AddedMessage[] => turns.get(conversation)?.waiting.splice(0) ?? [];
