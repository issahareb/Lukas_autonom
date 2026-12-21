// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libChatWorkStateMessages as localizedCopy } from "../locales/de";
/** Shared foreground work state for dashboard chat and verified owner calls. */
export const stopWishes = new Set<number>();
export const runningTurns = new Map<number, number>();
const modelWork = new Map<number, Set<AbortController>>();
export async function withChatCancellation<T>(id: number, run: (signal: AbortSignal) => Promise<T>, remainingMs = Infinity): Promise<T | undefined> {
  if (stopWishes.has(id) || !(remainingMs > 0)) return;
  const controller = new AbortController();
  const group = modelWork.get(id) ?? new Set<AbortController>();
  modelWork.set(id, group);
  group.add(controller);
  // A task deadline is not a user stop. Never carry it over into the next turn.
  const timer = remainingMs <= 2_147_483_647
    ? setTimeout(() => controller.abort(new DOMException("Task deadline reached", "TimeoutError")), Math.ceil(remainingMs))
    : undefined;
  try {
    const result = await run(controller.signal);
    return controller.signal.aborted ? undefined : result;
  } catch (error) {
    if (!controller.signal.aborted) throw error;
    return undefined;
  } finally {
    clearTimeout(timer);
    group.delete(controller);
    if (!group.size) modelWork.delete(id);
  }
}
const phoneWork = new Map<number, AbortController>();

export function stopConversationWork(id: number): void {
  stopWishes.add(id);
  for (const controller of modelWork.get(id) ?? []) controller.abort();
  phoneWork.get(id)?.abort(new DOMException(localizedCopy.stopConversationWorkStopped, "AbortError"));
}
export function shutdownOwnerPhoneWork(): void {
  for (const controller of phoneWork.values()) controller.abort(new DOMException(localizedCopy.shutdownOwnerPhoneServerRestarted, "AbortError"));
}
export function beginOwnerPhoneWork(id: number, controller: AbortController): () => void {
  if (runningTurns.has(id)) throw new Error(localizedCopy.beginOwnerPhoneConversationAlreadyBeingWorked);
  stopWishes.delete(id); runningTurns.set(id, Date.now()); phoneWork.set(id, controller);
  return () => {
    if (phoneWork.get(id) !== controller) return;
    phoneWork.delete(id); runningTurns.delete(id); stopWishes.delete(id);
  };
}

// Preserve the existing module API for consumers.
export { stopWishes as stoppWuensche };
export { runningTurns as laufendeZuege };
