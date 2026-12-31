// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Studio from "./studio";

const renderMedia = vi.hoisted(() => vi.fn());
vi.mock("@workspace/api-client-react", () => ({
  useGetMediaJobs: () => ({ data: [] }),
  getGetMediaJobsQueryKey: () => ["media-jobs"],
  useGenerateHiggsfieldPrompt: () => ({
    mutateAsync: async () => ({
      prompt: "Test",
      suggestedModel: "seedance_2_5",
    }),
  }),
  useGenerateMedia: () => ({ mutateAsync: renderMedia }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/components/page-header", () => ({ PageHeader: () => null }));

afterEach(() => {
  localStorage.removeItem("lukas.studio.pod.v1");
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps Higgsfield as the entry point even with a stored target and a deep link", async () => {
  localStorage.setItem("lukas.studio.pod.v1", "abcdefghijklmn");
  history.replaceState(null, "", "/studio#pod=opqrstuvwxyz");
  const fetch = vi.fn(async (_url: string) =>
    Response.json({
      image: [
        { id: "nano_banana_pro", name: "Nano Banana Pro", wofuer: "Text" },
      ],
      video: [
        { id: "seedance_2_5", name: "Seedance 2.5", wofuer: "Video" },
        { id: "kling3_0", name: "Kling 3.0", wofuer: "Motion" },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  render(<Studio />);
  expect(await screen.findByText("Nano Banana Pro")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Foto- und Videodienste" })).toHaveAttribute("href", "/plugins?group=media");
  if (import.meta.env.VITE_PRIVATE_STUDIO === "1") {
    expect(screen.getByRole("button", { name: /Privat/ })).toBeInTheDocument();
  } else {
    expect(
      screen.queryByText(
        /Privates Bildstudio|Private image studio|RunPod|ComfyUI/i,
      ),
    ).toBeNull();
  }
  // Nothing but the models and what is connected. The stored target is not contacted.
  expect((fetch.mock.calls as unknown as [string][]).map(([url]) => url.replace(/^.*\/api\//, "")).sort()).toEqual(["higgsfield/models", "lukas/mcp", "plugins"]);
  expect(fetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/api\/higgsfield\/models$/),
    expect.anything(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Video" }));
  expect(screen.getByText(/Seedance 2.5 · Kling 3.0/)).toBeInTheDocument();
  fireEvent.change(screen.getAllByRole("textbox")[0], {
    target: { value: "Test" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: /Prompt erstellen|Create prompt/i }),
  );
  const kling = await screen.findByRole("option", { name: /Kling 3.0/ });
  fireEvent.change(kling.parentElement!, { target: { value: "kling3_0" } });
  expect(renderMedia).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Higgsfield/ }));
  await waitFor(() =>
    expect(renderMedia).toHaveBeenCalledWith({
      data: expect.objectContaining({ model: "kling3_0", prompt: "Test" }),
    }),
  );
  expect(
    await screen.findByText(/Auftrag läuft|Job in progress/),
  ).toBeInTheDocument();
  expect(renderMedia).toHaveBeenCalledTimes(1);
});
