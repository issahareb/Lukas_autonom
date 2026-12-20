#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that each tool from LUKAS_TOOLS is also described in Lukas' soul (lukas-soul.ts). Result:
 * Lukas had GitHub, email and shell access but claimed in chat that he had "no coding rights" — he
 * reads his own list and believes it more than the tool definition.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const toolsSrc = readFileSync(path.join(here, "../src/lib/lukas-tools-katalog.ts"), "utf8");
const soulSrc = readFileSync(path.join(here, "../src/lib/lukas-soul.ts"), "utf8");

const toolNames = [...toolsSrc.matchAll(/^\s{6}name: "([a-z_]+)"/gm)].map((m) => m[1]);
if (toolNames.length === 0) {
  console.error("No tools found — has the format changed in lukas-tools-catalog.ts?");
  process.exit(1);
}

const missing = toolNames.filter((name) => !soulSrc.includes(name));

if (missing.length > 0) {
  console.error(
    `FEHLT in lukas-soul.ts (Lukas weiss dann nicht, dass er das kann):\n` +
      missing.map((m) => `  - ${m}`).join("\n"),
  );
  process.exit(1);
}

console.log(`OK — alle ${toolNames.length} Tools sind in Lukas' Seele beschrieben.`);
