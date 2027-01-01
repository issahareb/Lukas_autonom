// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Re-export the shared core and specialize backend routing for voice jobs.
export * from "../../../../../lib/lukas-core/src/model/model-router";

// Rank only delegated work. GPT Live owns the audio connection throughout.
// PR #316 shares this exact ranking function. A core-ranked route already has
// a backup list, so integrating both changes cannot rank it twice.
import { routeLukasModel as coreRoute, canTakeOver, demandOf, fallbackRoutes, profileField,
  type ModelRoute, type RouteInput } from "../../../../../lib/lukas-core/src/model/model-router";
import { preferred } from "../../../../../lib/lukas-core/src/model/reviewed-routing";
import { tier } from "../../../../../lib/lukas-core/src/model/auto-selection";

export function routeLukasModel(input: RouteInput): ModelRoute {
  const route = coreRoute(input);
  const category = input.quick?.category;
  if ((category !== "sprache" && category !== "telefon") || !process.env.LUKAS_REVIEWED_ROUTES ||
      input.stuck || input.hasAttachments || input.attachmentKinds?.length || route.base || route.backup ||
      process.env.LUKAS_CORE_MODEL?.trim() || process.env["LUKAS_MODEL_FALLBACK_" + route.profile.toUpperCase()]?.trim() ||
      !["automatisch", "standard"].includes(profileField(route.profile).quelle)) return route;
  const choices = [route, ...fallbackRoutes(route)];
  const ranked = preferred(choices, demandOf(input).kind,
    (a, b) => tier(a) === tier(b) && tier(a) !== "mittel");
  if (ranked === choices || !canTakeOver(ranked[0]!, category)) return route;
  return { ...ranked[0]!, reason: route.reason + " (reviewed)",
    backup: ranked.slice(1).map(item => ({ ...item, backup: [] })) };
}
