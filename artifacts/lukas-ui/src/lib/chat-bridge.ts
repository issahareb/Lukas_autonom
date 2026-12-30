// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useSyncExternalStore } from "react";
import { clearHandoff, lastChat, queueChat, readHandoff, rememberChat, saveHomeDraft, type ChatHandoff } from "./chat-draft";

/*
 * The conversations are listed in the sidebar and in ⌘K, the open one lives on the chat page. While
 * that page is mounted it decides: it keeps drafts and does not let go of a running reply.
 */
type OpenChat = { activeId: number | null; busy: boolean; select: (id: number | null) => void; deliver: () => void };
let current: OpenChat | null = null;
const listeners = new Set<() => void>();
const set = (next: OpenChat | null) => { current = next; listeners.forEach(tell => tell()); };
const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

export const useOpenChat = () => useSyncExternalStore(subscribe, () => current, () => null);

/** The chat page reports which conversation is open, and takes over switching and handed-over messages. */
export function useReportOpenChat({ activeId, busy, select, deliver }: OpenChat) {
  const latest = useRef({ select, deliver });
  useEffect(() => { latest.current = { select, deliver }; });
  useEffect(() => {
    set({ activeId, busy, select: id => latest.current.select(id), deliver: () => latest.current.deliver() });
    return () => set(null);
  }, [activeId, busy]);
}

/** Start a new conversation with this message, or with it as a draft. Also works while the chat is already open. */
export function startChat(content: string, mode: ChatHandoff["mode"], navigate: (path: string) => void) {
  queueChat(content, mode);
  if (current) current.deliver();
  else navigate("/chat");
}

/** Open a conversation from anywhere; null opens a fresh one. */
export function openChat(id: number | null, navigate: (path: string) => void) {
  if (current) { current.select(id); return; }
  // A message that was never delivered goes back to the start page instead of into this conversation.
  const waiting = readHandoff();
  if (waiting) {
    if (waiting.conversationId === undefined) saveHomeDraft(waiting.content);
    clearHandoff(waiting.id);
  }
  rememberChat(id);
  navigate("/chat");
}

type AppWindow = Window & { webkit?: { messageHandlers?: { lukas?: { postMessage: (wish: unknown) => void } } } };
const appHandler = () => (window as AppWindow).webkit?.messageHandlers?.lukas;
/** Inside the iPhone app the conversations are the app's own screen. */
export const inApp = () => !!appHandler();
/** Hands the conversation this page wanted to open to the app: an existing one, or a new one with its text. */
export function handChatToApp() {
  const waiting = readHandoff();
  if (waiting) clearHandoff(waiting.id);
  appHandler()?.postMessage(waiting && !waiting.conversationId ? { type: "chat", text: waiting.content, send: waiting.mode === "send" } : { type: "chat", id: waiting?.conversationId ?? lastChat() });
}
