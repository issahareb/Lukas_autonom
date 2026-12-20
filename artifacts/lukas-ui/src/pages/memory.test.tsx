// SPDX-License-Identifier: AGPL-3.0-only
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SprachProvider as LanguageProvider, useSprache as useLanguage } from "@/lib/i18n";
import Memory from "./memory";

const api = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock("@workspace/api-client-react", () => ({
  useGetLukasStatus: () => ({ data: { memoriesCount: 134 } }),
  useGetMemories: api.read,
  useCreateMemory: () => ({ mutateAsync: api.save, isPending: false }),
  useDeleteMemory: () => ({ mutateAsync: api.remove, isPending: false }),
  getGetMemoriesQueryKey: () => ["memories"],
  getGetLukasStatusQueryKey: () => ["status"],
}));

const entry = { id: 33, content: "Übergabe prüfen", category: "personal", importance: 5, tags: [], createdAt: "2026-01-03T17:01:00Z" };
function Toggle() {
  const { setzeWahl: setPreference } = useLanguage();
  return <button onClick={() => setPreference("de")}>DE</button>;
}
function open() {
  const client = new QueryClient();
  vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><LanguageProvider><Toggle /><Memory /></LanguageProvider></QueryClientProvider>);
  return client;
}
function start() {
  fireEvent.click(screen.getByRole("button", { name: "New memory" }));
  const draft = screen.getByPlaceholderText("What should Lukas remember?");
  fireEvent.change(draft, { target: { value: entry.content } });
  return draft;
}
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.setItem("lukas_sprache", "en");
  api.read.mockReturnValue({ data: [], isLoading: false, isError: false });
});
describe("Memory uses the selected language without translating data", () => {
  it("keeps the query and stored identifiers as the original filter and keys", () => {
    api.read.mockReturnValue({ data: [{ ...entry, category: "work", tags: ["Lernen"] }] });
    open();
    expect(screen.getByText("1 of 134 loaded")).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText("#Lernen")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search memories"), { target: { value: "Büro" } });
    expect(api.read).toHaveBeenLastCalledWith({ limit: 100, search: "Büro", exclude: "conversation", category: undefined });
    fireEvent.click(screen.getByText("DE"));
    expect(screen.getByText("1 von 134 geladen")).toBeInTheDocument();
    expect(screen.getByText("Arbeit")).toBeInTheDocument();
    expect(screen.getByLabelText("Erinnerungen durchsuchen")).toHaveValue("Büro");
    expect(screen.getByText(entry.content)).toBeInTheDocument();
  });

  it("expands long text without corrupting emoji or hiding custom categories", () => {
    const content = "x".repeat(399) + "📄Ende";
    api.read.mockReturnValue({ data: [{ ...entry, content, category: "constructor" }] });
    open();
    expect(screen.getByText("x".repeat(399) + "…")).toBeInTheDocument();
    expect(screen.getByText("constructor")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Read in full" }));
    expect(screen.getByText(content)).toBeInTheDocument();
  });

  it("shows a partial read failure for malformed rows and preserves valid items", () => {
    api.read.mockReturnValue({ data: [entry, { ...entry, id: 44, createdAt: "not a date" }, null] });
    open();
    expect(screen.getByText(entry.content)).toBeInTheDocument();
    expect(screen.getByText("Could not load all memories.")).toBeInTheDocument();
    expect(screen.queryByText("No memories yet")).toBeNull();
  });

  it("rejects a malformed response instead of reporting an empty collection", () => {
    api.read.mockReturnValue({ data: { error: true } });
    open();
    expect(screen.getByText("Could not load all memories.")).toBeInTheDocument();
    expect(screen.queryByText("No memories yet")).toBeNull();
  });

  it("requires a whole importance value and refreshes the count after a confirmed save", async () => {
    api.save.mockResolvedValue({ ...entry, tags: ["Büro", "draft"] });
    const client = open();
    start();
    const importance = screen.getByLabelText("Importance (1–10)");
    for (const value of ["", "0", "11", "5.5"]) {
      fireEvent.change(importance, { target: { value } });
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    }
    fireEvent.change(importance, { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Tags (separated by commas)"), { target: { value: " Büro , draft " } });
    submit();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.save).toHaveBeenCalledWith({ data: { content: entry.content, category: "personal", importance: 5, tags: ["Büro", "draft"] } });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["status"] });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["memories"] });
  });

  it("retains a draft after an unrelated success response", async () => {
    api.save.mockResolvedValue({ ...entry, content: "not the same" });
    open();
    const draft = start();
    submit();
    expect(await screen.findByText(/Save unconfirmed/)).toBeInTheDocument();
    expect(draft).toHaveValue(entry.content);
  });

  it("a late save cannot clear a newer draft or create duplicate submissions", async () => {
    let resolve!: (value: typeof entry) => void;
    api.save.mockReturnValue(new Promise(res => { resolve = res; }));
    open();
    const draft = start();
    submit();
    submit();
    fireEvent.change(draft, { target: { value: "New note" } });
    await act(async () => resolve(entry));
    expect(draft).toHaveValue("New note");
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it("does not claim a deletion when the underlying request failed", async () => {
    api.read.mockReturnValue({ data: [entry] });
    api.remove.mockRejectedValue(new Error("fixture"));
    open();
    fireEvent.click(screen.getByRole("button", { name: "Delete memory" }));
    expect(await screen.findByText("Could not delete this memory.")).toBeInTheDocument();
    expect(api.remove).toHaveBeenCalledWith({ id: 33 });
    expect(screen.getByText(entry.content)).toBeInTheDocument();
  });
});
