// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pool } from "@workspace/db";
import { activeServers } from "../lib/mcp";
import { loadEmergencyStop } from "../lib/emergency-stop";
import { backgroundPaused } from "../lib/background-pause";
import { personalPlugins, trustedStudio } from "./market";

export const marketplace = personalPlugins(pool, {
  stopped: async () => (await loadEmergencyStop()).aktiv,
  paused: backgroundPaused,
  studio: async () =>
    (await activeServers())
      .filter((s) => trustedStudio(s.url))
      .flatMap((s) => s.tools.map((t) => t.name))
      .filter((name) => ["generate_image", "generate_video"].includes(name)),
});

export function startAdWatch() {
  if (
    process.env.LUKAS_AD_AUTO_PAUSE !== "true" ||
    process.env.LUKAS_AD_CHANGES !== "true"
  )
    return;
  setInterval(() => {
    void marketplace
      .tick()
      .catch(() => console.warn("Campaign review unavailable"));
  }, 300_000).unref();
}
