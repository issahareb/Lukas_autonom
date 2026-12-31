// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handChatToApp, inApp } from "./chat-bridge";
import { clearHandoff, queueChat, readHandoff, rememberChat, saveHandoff } from "./chat-draft";

const post = vi.fn();
beforeEach(() => {
  sessionStorage.clear(); post.mockReset();
  const old = readHandoff(); if (old) clearHandoff(old.id);
  vi.stubGlobal("webkit", { messageHandlers: { lukas: { postMessage: post } } });
});
afterEach(() => vi.unstubAllGlobals());

it("hands a new message with its text to the app, and only once", () => {
  expect(inApp()).toBe(true);
  queueChat("Was steht heute an?", "send");
  handChatToApp();
  expect(post).toHaveBeenLastCalledWith({ type: "chat", text: "Was steht heute an?", send: true });
  queueChat("Ein Entwurf", "draft");
  handChatToApp();
  expect(post).toHaveBeenLastCalledWith({ type: "chat", text: "Ein Entwurf", send: false });
  expect(readHandoff()).toBeNull();
});

it("opens the conversation a message belongs to, otherwise the last one", () => {
  rememberChat(7);
  handChatToApp();
  expect(post).toHaveBeenLastCalledWith({ type: "chat", id: 7 });
  saveHandoff({ id: "a", content: "Frage", mode: "draft", conversationId: 9 });
  handChatToApp();
  expect(post).toHaveBeenLastCalledWith({ type: "chat", id: 9 });
  rememberChat(null);
  handChatToApp();
  expect(post).toHaveBeenLastCalledWith({ type: "chat", id: null });
});

it("does nothing in an ordinary browser", () => {
  vi.unstubAllGlobals();
  expect(inApp()).toBe(false);
  expect(handChatToApp).not.toThrow();
});
