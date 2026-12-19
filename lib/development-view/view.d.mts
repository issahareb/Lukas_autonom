// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export function mountDevelopment(
  root: HTMLElement,
  options: {
    locale: string;
    request: (path: string, data?: Record<string, unknown>) => Promise<unknown>;
  },
): () => void;
