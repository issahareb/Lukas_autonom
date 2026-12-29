// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Keep private commands and links out of chat history even on public installations.
export function modelCommand(input: string) {
  return (
    /^\/(?:modell|model)(?:\s+([\s\S]*))?$/i.exec(input.trim())?.[1]?.trim() ??
    (/^\/(?:modell|model)$/i.test(input.trim()) ? "" : null)
  );
}
