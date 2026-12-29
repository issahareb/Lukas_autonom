// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { localBriefing, planPreference } from "./plan-session";
/** The notice a question is about. Lukas gets its text from the server, never from this page. */
export type NoticeLink = { id: number; betreff: string };
export type ChatHandoff = { id: string; content: string; mode: 'send' | 'draft'; conversationId?: number; attempted?: boolean; notice?: NoticeLink };
const HANDOFF = 'lukas_chat_handoff';
let fallback: ChatHandoff | null = null;
const get = (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } };
const put = (key: string, value: string | null) => { try { value === null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, value); } catch { /* In-memory handoff still works when storage is unavailable. */ } };
const noticeLink = (value: unknown): NoticeLink | undefined => {
  const { id, betreff } = (value ?? {}) as Partial<NoticeLink>;
  return Number.isSafeInteger(id) && id! > 0 && typeof betreff === 'string' ? { id: id!, betreff } : undefined;
};
export function queueChat(content: string, mode: ChatHandoff['mode'], notice?: NoticeLink): ChatHandoff {
  // The home screen and command palette have no route preview.
  if (mode === "send" && planPreference() && !localBriefing(content)) mode = "draft";
  const item: ChatHandoff = { id: crypto.randomUUID(), content, mode, ...(notice && { notice: { id: notice.id, betreff: notice.betreff } }) };
  saveHandoff(item); return item;
}
export function saveHandoff(item: ChatHandoff) { fallback = item; put(HANDOFF, JSON.stringify(item)); }
export function readHandoff(): ChatHandoff | null {
  try {
    const raw = get(HANDOFF);
    if (raw) {
      const value = JSON.parse(raw);
      if (typeof value.id === 'string' && typeof value.content === 'string' && ['send','draft'].includes(value.mode)) return { ...value, notice: noticeLink(value.notice) };
    }
  } catch { /* A damaged stored draft must not crash navigation. */ }
  const legacy = get('lukas_startfrage');
  if (legacy) { const value = queueChat(legacy, 'send'); put('lukas_startfrage', null); return value; }
  return fallback;
}
// Chosen on the start page, uploaded as soon as the conversation exists. File objects cannot be stored.
let files: File[] = [];
export const queueFiles = (chosen: File[]) => { files = chosen; };
export const takeFiles = () => { const chosen = files; files = []; return chosen; };
export function clearHandoff(id: string) { if (readHandoff()?.id === id) { fallback = null; put(HANDOFF, null); } }
export const readDraft = (id: number | null) => id ? get(`lukas_draft_${id}`) ?? '' : '';
export const saveDraft = (id: number | null, value: string) => { if (id) put(`lukas_draft_${id}`, value || null); };
/** The notice belongs to the draft of its conversation until the question is sent. */
export function readAbout(id: number | null): NoticeLink | null {
  try { return (id && noticeLink(JSON.parse(get(`lukas_about_${id}`) ?? 'null'))) || null; } catch { return null; }
}
export const saveAbout = (id: number | null, notice: NoticeLink | null) => { if (id) put(`lukas_about_${id}`, notice && JSON.stringify(notice)); };
export function lastChat(): number | null { const id = Number(get('lukas_active_chat')); return Number.isSafeInteger(id) && id > 0 ? id : null; }
export const rememberChat = (id: number | null) => put('lukas_active_chat', id ? String(id) : null);
export const readHomeDraft = () => get('lukas_home_draft') ?? '';
export const saveHomeDraft = (value: string) => put('lukas_home_draft', value || null);
