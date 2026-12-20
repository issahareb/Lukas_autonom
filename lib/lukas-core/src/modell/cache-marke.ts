// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The boundary between the stable and the changing part of the system prompt. WOFUER: Anthropic
 * compares prefixes only on set cache brands. If there is exactly one at the end of the whole system
 * prompt, then the stored block is everything — including the state of feeling, memories and budget
 * that change between two messages. The hit thus fails with each new message, although the first are
 * about 11,600 tokens byte-equal. OWN FACTS WITHOUT DEHAENGIENTS, and this is not a tidy fimmel: the
 * brand is set in system-prompt.ts and read in model-client.ts. If the model client were to import
 * the constant from system-prompt, it would put the database into a path that doesn’t need it — and
 * that’s exactly what two tests have broken down here before, because they slim the model path. The
 * value is deliberately a line that doesn't appear in a real prompt, and if it stops accidentally,
 * you'll see it immediately instead of never.
 */
export const CACHE_TRENNER = "<<<LUKAS_CACHE_TRENNER>>>";

/** Removes the brand — for any way that needs the prompt as ONE text. */
export function ohneTrenner(text: string): string {
  return text.includes(CACHE_TRENNER) ? text.split(CACHE_TRENNER).join("\n") : text;
}

export type SystemBlock = {
  type: "text";
  text: string;
  cache_control: { type: "ephemeral" };
};

/**
 * Breaking the system prompt into the block that Anthropic gets. THE COMPATIBILITY THAT IT APPLIES:
 * two prompts that differ only behind the brand must give a BYTE-LIKE first block. Only then
 * Anthropic will find the prefix again next time. Everything else here — the number of blocks, the
 * order — follows from this. This is the old behavior and for short prompts (sub-employees, public
 * widget) also the right one: there is no stable part that was worth separating. Empty blocks never
 * arise — Anthropic rejects them, and a prompt that ends right on the brand is a completely normal
 * case.
 */
export function systemBloecke(system: string): SystemBlock[] {
  const marke = { type: "ephemeral" } as const;
  if (!system.includes(CACHE_TRENNER)) {
    return [{ type: "text", text: system, cache_control: marke }];
  }

  const [stabil, ...rest] = system.split(CACHE_TRENNER);
  const wechselnd = rest.join("\n");

  if (!stabil.trim()) {
    return [{ type: "text", text: wechselnd, cache_control: marke }];
  }

  const bloecke: SystemBlock[] = [{ type: "text", text: stabil, cache_control: marke }];
  if (wechselnd.trim()) {
    bloecke.push({ type: "text", text: wechselnd, cache_control: marke });
  }
  return bloecke;
}
