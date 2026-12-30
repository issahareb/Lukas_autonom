// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { useCommandList } from "./command-list";

const send = vi.fn();
function Bar() {
  const [draft, setDraft] = useState("");
  const commands = useCommandList(draft, setDraft);
  return <>{commands.list}<textarea aria-label="Text" value={draft} onChange={e => setDraft(e.target.value)} {...commands.field}
    onKeyDown={e => { if (!commands.onKeyDown(e) && e.key === "Enter") { e.preventDefault(); send(draft); } }} /></>;
}
const start = () => { send.mockReset(); render(<Bar />); return { user: userEvent.setup(), field: screen.getByLabelText("Text") }; };

it("takes a command with the arrows and Enter, and sends only afterwards", async () => {
  const { user, field } = start();
  await user.type(field, "/");
  expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{ArrowUp}{ArrowDown}{ArrowDown}");
  expect(field).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { selected: true }).id);
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent("/agent");
  await user.keyboard("{Enter}");
  expect(field).toHaveValue("/agent ");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(send).not.toHaveBeenCalled();
  await user.type(field, "Texter Hallo{Enter}");
  expect(send).toHaveBeenCalledExactlyOnceWith("/agent Texter Hallo");
});

it("sends a command that is already complete, takes one by click and closes on Escape", async () => {
  const { user, field } = start();
  await user.type(field, "/heute{Enter}");
  expect(send).toHaveBeenCalledExactlyOnceWith("/heute");
  await user.clear(field);
  await user.type(field, "/sch");
  await user.click(screen.getByRole("option", { name: /schreiben/ }));
  expect(field).toHaveValue("Schreibe einen Entwurf für ");
  await user.clear(field);
  await user.type(field, "/zi{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(field).toHaveValue("/zi");
});
