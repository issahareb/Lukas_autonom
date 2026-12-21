// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  getListAktionenQueryKey,
  klaereAktion,
  useGetProposals,
  useListAktionen,
  useReviewSmsHold,
} from "@workspace/api-client-react";

const filter = { status: "unklar", limit: 20 } as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

it("accepts partial query settings and uses the caller's cache without an implicit request", async () => {
  const request = vi.fn(async () => Response.json([{ id: 17 }]));
  vi.stubGlobal("fetch", request);
  const outer = new QueryClient();
  const local = new QueryClient();
  const key = getListAktionenQueryKey(filter);
  outer.setQueryData(key, [{ id: 4 }]);
  local.setQueryData(key, [{ id: 12 }]);
  const hook = renderHook(() => ({
    own: useListAktionen(filter, { query: { enabled: false } }, local),
    parent: useListAktionen(filter, { query: { enabled: false } }),
    proposals: useGetProposals({ query: { enabled: false } }),
  }), {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={outer}>{children}</QueryClientProvider>,
  });
  try {
    expect(hook.result.current.parent.data?.[0].id).toBe(4);
    expect(hook.result.current.own.data?.[0].id).toBe(12);
    expect(hook.result.current.proposals.fetchStatus).toBe("idle");
    expect(request).not.toHaveBeenCalled();
    await hook.result.current.own.refetch();
    await waitFor(() => expect(hook.result.current.own.data?.[0].id).toBe(17));
    expect(hook.result.current.parent.data?.[0].id).toBe(4);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "/api/lukas/aktionen?status=unklar&limit=20",
      expect.objectContaining({ method: "GET", signal: expect.anything() }),
    );
  } finally {
    hook.unmount();
    outer.clear();
    local.clear();
  }
});

it("keeps SMS review in the selected mutation cache and retains non-SMS options", async () => {
  const received: { url: string; method?: string; text?: BodyInit | null; label: string | null }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    received.push({ url, method: init.method, text: init.body, label: new Headers(init.headers).get("X-Example") });
    return Response.json({ ok: true });
  });
  const outer = new QueryClient();
  const local = new QueryClient();
  const hook = renderHook(() => useReviewSmsHold(undefined, local), {
    wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={outer}>{children}</QueryClientProvider>,
  });
  try {
    expect(received).toHaveLength(0);
    const result = await hook.result.current.mutateAsync({ id: 18, data: { reviewedSmsId: 61 } });
    expect(result.ok).toBe(true);
    expect(local.getMutationCache().getAll()).toHaveLength(1);
    expect(outer.getMutationCache().getAll()).toHaveLength(0);
    const ordinary: Promise<void> = klaereAktion(22, { headers: { "X-Example": "old-client" } });
    await ordinary;
    expect(received).toEqual([
      { url: "/api/lukas/aktionen/18/review-sms", method: "POST", text: '{"reviewedSmsId":61}', label: null },
      { url: "/api/lukas/aktionen/22/geklaert", method: "POST", text: undefined, label: "old-client" },
    ]);
  } finally {
    hook.unmount();
    outer.clear();
    local.clear();
  }
});
