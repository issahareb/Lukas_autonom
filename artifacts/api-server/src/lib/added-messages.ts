// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { parseDayCommand } from "./day-briefing";
import { parseGoalCommand } from "./goal-command";

/**
 * Messages the person adds while Lukas is still working. The running turn takes them between two
 * steps. What it does not take stays with the client, which sends it as the next message: nothing is
 * kept here beyond the turn, so nothing can be lost or answered twice.
 */
export type AddedMessage = { key: string; content: string };
const MOST = 5;
const LONGEST = 20_000;
const turns = new Map<number, AddedMessage[]>();

/** The turn takes additions until the returned function is called. */
export function openForAdditions(conversation: number): () => void {
  const waiting: AddedMessage[] = [];
  turns.set(conversation, waiting);
  return () => { if (turns.get(conversation) === waiting) turns.delete(conversation); };
}

/** False when nobody works on it any more, or when the text is a command of its own. */
export function addMessage(conversation: number, { key, content }: AddedMessage): boolean {
  const waiting = turns.get(conversation);
  if (!waiting || !content.trim() || content.length > LONGEST) return false;
  // A repeated request after a lost connection adds nothing.
  if (waiting.some(message => message.key === key)) return true;
  if (waiting.length >= MOST || parseDayCommand(content) || parseGoalCommand(content)) return false;
  waiting.push({ key, content });
  return true;
}

/** Everything that has arrived since the last step, in order. */
export const takeAdded = (conversation: number): AddedMessage[] => turns.get(conversation)?.splice(0) ?? [];
