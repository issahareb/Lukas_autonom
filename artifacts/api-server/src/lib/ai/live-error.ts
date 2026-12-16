// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** Shared without importing the session manager or tool runtime. */
export class LiveSessionError extends Error {
  constructor(message: string, readonly accepted = false) {
    super(message);
    this.name = "LiveSessionError";
  }
}
