// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi, afterEach } from "vitest";
import { modelCommand } from "@/lib/studio-command";
import { ModelImport, podCommand } from "./model-import";
afterEach(() => vi.unstubAllGlobals());
const link = "https://huggingface.co/example/cube";
it("only intercepts explicit local model commands", () => {
  expect(modelCommand("/modell " + link)).toBe(link);
  expect(modelCommand("/model")).toBe("");
  expect(modelCommand("summarize " + link)).toBeNull();
  expect(modelCommand("/models")).toBeNull();
});
it("requires fresh consent after changing the destination", async () => {
  const actions: Record<string, unknown>[] = [];
  const job = {
    link,
    id: "unique",
    phase: "review",
    choices: [
      {
        name: "cube.safetensors",
        sha256: "c".repeat(64),
        bytes: 9000000,
        folder: "checkpoints",
        revision: "a".repeat(40),
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const data = JSON.parse(String(init.body));
      actions.push(data);
      return Response.json({
        online: true,
        job: data.op === "status" ? null : job,
      });
    }),
  );
  render(<ModelImport initial={link} />);
  const check = screen.getByText("Link prüfen");
  await waitFor(() => expect(check).toBeEnabled());
  fireEvent.click(check);
  const submit = await screen.findByText("Installieren");
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(submit).toBeEnabled();
  fireEvent.change(screen.getByLabelText(/Zielordner prüfen/), {
    target: { value: "loras" },
  });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(submit);
  await waitFor(() =>
    expect(actions.at(-1)).toEqual({
      op: "approve",
      confirm: true,
      id: "unique",
      folder: "loras",
      sha256: "c".repeat(64),
    }),
  );
});
it("does not submit when offline", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ online: false, job: null })),
  );
  render(<ModelImport initial={link} />);
  await screen.findByText("Kein aktiver Pod verbunden.");
  expect(screen.getByText("Link prüfen")).toBeDisabled();
});
it("switches models without generating and clears prior consent", async () => {
  const ops: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, i: RequestInit) => {
      ops.push(JSON.parse(String(i.body)).op);
      return Response.json({
        online: true,
        ready: ["moss", "krea"],
        pairing: "paired",
        job: null,
      });
    }),
  );
  render(<ModelImport initial="" />);
  const picker = await screen.findByRole("combobox");
  expect(screen.queryByLabelText("Prompt")).toBeNull();
  fireEvent.change(picker, { target: { value: "sdxl" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(picker, { target: { value: "qwen" } });
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  fireEvent.change(picker, { target: { value: "krea" } });
  expect(screen.queryByLabelText("Prompt")).toBeNull();
  expect(ops).toEqual(["status"]);
  fireEvent.click(screen.getByText("Leere Vorlage in ComfyUI speichern"));
  await waitFor(() => expect(ops).toEqual(["status", "template"]));
});

it("checks the worker hash before launching against the current host", () => {
  expect(podCommand("localhost;other")).toBe("");
  expect(podCommand("app.example.org")).toMatch(
    /sha256sum -c - && python3 -ISB .* --pair app\.example\.org$/,
  );
});
it("never forwards private query strings or chat text", async () => {
  const send = vi.fn(async () => Response.json({ online: true, job: null }));
  vi.stubGlobal("fetch", send);
  render(<ModelImport initial={link + "?token=example"} />);
  await screen.findByText("Pod verbunden");
  expect(screen.getByText("Link prüfen")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Modell-URL"), {
    target: { value: "example prompt" },
  });
  expect(screen.getByText("Link prüfen")).toBeDisabled();
  expect(send).toHaveBeenCalledTimes(1);
});
