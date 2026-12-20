// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
type UsageSource = "unteragent" | "chat" | "autonomie" | "reflexion" | "moltbook" | "studio" | "ausgabe" | "telefon" | "sprache" | "portfolio" | "sonstige" | "unzugeordnet";

// Keep pending writes alive until graceful shutdown, without putting the
// database latency on the voice/model response path.
const pending = new Set<Promise<unknown>>();
function usageWrite(job: Promise<unknown>): void {
  pending.add(job);
  void job.finally(() => pending.delete(job)).catch(() => {});
}
async function usageClear(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending]);
}

// Preserve the existing module API for consumers.
export type { UsageSource as VerbrauchsQuelle };
export { usageWrite as verbrauchSchreiben };
export { usageClear as verbrauchLeeren };
