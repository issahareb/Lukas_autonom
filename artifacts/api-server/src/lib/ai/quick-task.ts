// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { needsKnownPrice } from "@workspace/lukas-core/usage/spend-policy";

/**
 * What the router needs to use own servers for small tasks. Autonomous work pays from the budget,
 * and nobody knows what a request to an own server costs, so it stays with a model that has a price.
 */
export function quickTask(category: string, conversation?: string): { category: string; conversation?: string } | undefined {
  return needsKnownPrice(category) ? undefined : { category, ...(conversation ? { conversation } : {}) };
}
