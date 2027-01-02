// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { AsyncLocalStorage } from "node:async_hooks";
import type { callLukasModel } from "./model-client";

// An operation-scoped transport, never a provider in the global routing table.
// Detached children keep a closed scope instead of falling back to an API key.
type Binding = {
  signal: AbortSignal;
  model: string;
  check: () => Promise<void>;
  invoke: typeof callLukasModel;
};
const current = new AsyncLocalStorage<Binding>();

export function personalPlan() { return current.getStore(); }
export async function withPersonalPlan<T>(binding: Binding, run: () => Promise<T>): Promise<T> {
  if (current.getStore()) throw new Error("Cannot replace an active plan");
  const end = new AbortController();
  const signal = AbortSignal.any([binding.signal, end.signal]);
  const check = async () => {
    signal.throwIfAborted();
    await binding.check();
    signal.throwIfAborted();
  };
  return current.run({
    signal, model: binding.model, check,
    async invoke(input) {
      await check();
      input.signal?.throwIfAborted();
      const result = await binding.invoke({
        ...input, signal: input.signal ? AbortSignal.any([input.signal, signal]) : signal,
      });
      signal.throwIfAborted();
      return result;
    },
  }, async () => {
    try { signal.throwIfAborted(); return await run(); }
    finally { end.abort(); }
  });
}
