// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { Bubble } from "./chat-message";
import { DraftFiles, MessageFiles, fileKind, isFilesOnly, type ChatFile } from "./chat-files";

const picture: ChatFile = { id: 7, filename: "Angebot.png", sizeBytes: 2048, kind: "image", url: "/api/attachments/file/7?until=1&key=a" };
const sheet: ChatFile = { id: 8, filename: "Preise 2027.pdf", sizeBytes: 3 * 1024 * 1024, kind: "pdf", url: "/api/attachments/file/8?until=1&key=b" };

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event("close")); });
});

it("shows pictures as pictures, opens them large and offers other files with name and size", async () => {
  const user = userEvent.setup();
  render(<MessageFiles own files={[picture, sheet]} />);
  expect(screen.getByRole("img", { name: "Angebot.png" })).toHaveAttribute("src", picture.url);
  const card = screen.getByRole("link", { name: /Preise 2027\.pdf/ });
  expect(card).toHaveAttribute("href", sheet.url);
  expect(card).toHaveAttribute("download", "Preise 2027.pdf");
  expect(card).toHaveTextContent("PDF · 3.0 MB");
  await user.click(screen.getByRole("button", { name: "Angebot.png öffnen" }));
  const view = screen.getByRole("dialog", { name: "Angebot.png" });
  expect(within(view).getByRole("link", { name: "Herunterladen" })).toHaveAttribute("href", picture.url);
  await user.click(within(view).getByRole("button", { name: "Schließen" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("never leaves a broken picture: it becomes a card and asks once for a new address", () => {
  const expired = vi.fn();
  const { rerender } = render(<MessageFiles files={[picture]} onExpired={expired} />);
  fireEvent.error(screen.getByRole("img"));
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("link", { name: /Angebot\.png/ })).toBeInTheDocument();
  expect(expired).toHaveBeenCalledOnce();
  // The new address gets its own chance.
  rerender(<MessageFiles files={[{ ...picture, url: "/api/attachments/file/7?until=2&key=c" }]} onExpired={expired} />);
  expect(screen.getByRole("img")).toHaveAttribute("src", "/api/attachments/file/7?until=2&key=c");
});

it("leaves no empty bubble under a message of files alone", () => {
  const { container, rerender } = render(<Bubble own files={<MessageFiles own files={[picture]} />}>{false}{null}{[]}</Bubble>);
  expect(screen.getByRole("img", { name: "Angebot.png" })).toBeInTheDocument();
  expect(container.querySelector(".chat-bubble")).toBeNull();
  rerender(<Bubble own>{false}Hallo</Bubble>);
  expect(container.querySelector(".chat-bubble")).toHaveTextContent("Hallo");
});

it("plays an own video in the conversation", () => {
  render(<MessageFiles own files={[{ ...picture, id: 9, filename: "Rundgang.mov", kind: "video" }]} />);
  expect(screen.getByLabelText("Rundgang.mov")).toHaveAttribute("src", `${picture.url}#t=0.001`);
});

it("shows chosen files in the bar, also while they are still on their way", async () => {
  const remove = vi.fn();
  render(<DraftFiles onRemove={remove} files={[sheet, { id: "neu-0", filename: "Foto.jpg", sizeBytes: 10, kind: "image", preview: "blob:foto" }]} />);
  expect(screen.getByRole("img", { name: "Foto.jpg" })).toHaveAttribute("src", "blob:foto");
  expect(screen.getByRole("status", { name: "lädt hoch…" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Foto.jpg entfernen" })).toBeNull();
  await userEvent.setup().click(screen.getByRole("button", { name: "Preise 2027.pdf entfernen" }));
  expect(remove).toHaveBeenCalledExactlyOnceWith(8);
});

it("recognises the kind of a file also without a type, and the stand-in text in both languages", () => {
  expect(fileKind(new File([""], "IMG_1.HEIC"))).toBe("image");
  expect(fileKind(new File([""], "clip.MOV"))).toBe("video");
  expect(fileKind(new File([""], "zeichnung.svg", { type: "image/svg+xml" }))).toBe("text");
  expect(fileKind(new File([""], "archiv.zip"))).toBe("other");
  expect(isFilesOnly("(Datei angehängt)") && isFilesOnly("(File attached)")).toBe(true);
  expect(isFilesOnly("Datei angehängt, bitte prüfen")).toBe(false);
});
