// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { AsyncLocalStorage } from "node:async_hooks";
import { ohneGeheimnisse as stripSecrets } from "./skill-learning-core.ts";

/** A host-only boundary inherited by asynchronous children. An isolated
 * evaluation can create fixtures in its own DB but never use personal recall. */
const isolated = new AsyncLocalStorage<boolean>();
export function withoutPersonalKnowledge<T>(work: () => T): T {
  return isolated.run(true, work);
}
export function privateKnowledgeAllowed(): boolean {
  return (
    !isolated.getStore() && process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace"
  );
}

/** Minimise recall, embeddings and procedure examples independently from the
 * explicit archive. This is a conservative filter, not an arbitrary-secret detector. */
export function cleanKnowledge(text: string): string {
  return stripSecrets(text)
    .replace(/\b(?:Bearer|Basic)[ \t]+[A-Za-z0-9+_/=.~-]{8,}/gi, "[redacted]")
    .replace(
      /(["']?(?:api[_-]?key|access[_-]?token|password|passwort|secret|authorization)["']?\s*[:=]\s*["'])[^"'\n]{4,}(["'])/gi,
      "$1[redacted]$2",
    )
    .replace(
      /((?:https?|postgres(?:ql)?):\/\/)[^\s/@:]+:[^\s/@]+@/gi,
      "$1[redacted]@",
    );
}
