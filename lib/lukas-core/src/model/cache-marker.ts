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
export const CACHE_SEPARATOR = "<<<LUKAS_CACHE_TRENNER>>>";

/** Removes the brand — for any way that needs the prompt as ONE text. */
export function withoutSeparator(text: string): string {
  return text.includes(CACHE_SEPARATOR) ? text.split(CACHE_SEPARATOR).join("\n") : text;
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
export function systemBlocks(system: string): SystemBlock[] {
  const marker = { type: "ephemeral" } as const;
  if (!system.includes(CACHE_SEPARATOR)) {
    return [{ type: "text", text: system, cache_control: marker }];
  }

  const [stable, ...rest] = system.split(CACHE_SEPARATOR);
  const alternating = rest.join("\n");

  if (!stable.trim()) {
    return [{ type: "text", text: alternating, cache_control: marker }];
  }

  const blocks: SystemBlock[] = [{ type: "text", text: stable, cache_control: marker }];
  if (alternating.trim()) {
    blocks.push({ type: "text", text: alternating, cache_control: marker });
  }
  return blocks;
}

// Preserve the existing module API for consumers.
export { CACHE_SEPARATOR as CACHE_TRENNER };
export { withoutSeparator as ohneTrenner };
export { systemBlocks as systemBloecke };
