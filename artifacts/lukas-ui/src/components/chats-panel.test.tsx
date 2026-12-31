// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ChatsButton, ChatsPanel } from "./chats-panel";

const chats = vi.hoisted(() => ({ list: [] as object[] }));
vi.mock("@workspace/api-client-react", async original => ({ ...await original<object>(),
  useListAnthropicConversations: () => ({ data: chats.list, isLoading: false, isError: false, refetch: vi.fn() }),
  useDeleteAnthropicConversation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@tanstack/react-query", async original => ({ ...await original<object>(), useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }) }));

const now = new Date().toISOString();
const chat = (id: number, title: string, more = {}) => ({ id, title, createdAt: now, updatedAt: now, ...more });
beforeEach(() => { chats.list = [chat(1, "Angebot"), chat(2, "Reise nach Rom")]; });

it("marks the button when an answer waits elsewhere, but not for the chat that is open", () => {
  const button = () => screen.getByRole("button", { name: "Gespräche" });
  chats.list = [chat(1, "Angebot", { unread: true })];
  const view = render(<ChatsButton activeId={1} onOpen={() => {}} />);
  expect(button()).not.toHaveAttribute("aria-description");
  chats.list = [chat(1, "Angebot"), chat(2, "Reise", { running: true })];
  view.rerender(<ChatsButton activeId={1} onOpen={() => {}} />);
  expect(button()).toHaveAttribute("aria-description", "Lukas arbeitet");
  // A waiting answer says more than work that still goes on.
  chats.list = [chat(1, "Angebot"), chat(2, "Reise", { running: true }), chat(3, "Post", { unread: true })];
  view.rerender(<ChatsButton activeId={1} onOpen={() => {}} />);
  expect(button().getAttribute("aria-description")).toMatch(/^1 /);
});

it("searches, opens a conversation and starts the next search empty", async () => {
  const user = userEvent.setup(), selected = vi.fn();
  function Panel() {
    const [open, setOpen] = useState(true);
    return <><button onClick={() => setOpen(true)}>Auf</button><ChatsPanel open={open} onOpenChange={setOpen} onClosed={() => {}} activeId={1} busy={false} onSelect={selected}
      person="Mia" status="Verbunden" dark={false} onTheme={() => {}} onLogout={() => {}} /></>;
  }
  render(<Panel />);
  // Opening it does not raise the keys of a phone.
  expect(screen.getByRole("searchbox")).not.toHaveFocus();
  await user.type(screen.getByRole("searchbox"), "ROM");
  expect(screen.queryByRole("button", { name: /^Angebot/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: /^Reise nach Rom(?!.*löschen)/ }));
  expect(selected).toHaveBeenLastCalledWith(2);
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByText("Auf"));
  expect(screen.getByRole("searchbox")).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "Neuer Chat" }));
  expect(selected).toHaveBeenLastCalledWith(null);
  await user.click(screen.getByText("Auf"));
  expect(screen.getByRole("link", { name: /Mia.*Einstellungen/ })).toHaveAttribute("href", "/einstellungen");
});
