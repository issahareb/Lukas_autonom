// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Obsidian sync — writes the brain snapshot on the disk as a vault. The database is the truth; the
 * vault is completely rewritten on each consolidation (not a back channel). It used to be the
 * complete vault setup in here — and he only knew the half of Lukas: agents, episodes, claims,
 * strategies, diary. His memories, goals, feelings, his team and the open messages were missing, so
 * all connections to that were missing. So now the graph is built in brain.ts, ONE place, and it's
 * just being put down here. Open the memory-vault/ folder in Obsidian as a Vault — Graph view shows
 * the relationship network via the wikilinks, Brain.canvas shows the map placed.
 */
import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { baueGehirn as buildBrain, gehirnVault as brainVault } from "./brain";
import { logger } from "./logger";

const VAULT_DIR = process.env.MEMORY_VAULT_DIR ?? path.resolve(process.cwd(), "..", "..", "memory-vault");

export async function syncObsidianVault(): Promise<string> {
  const brain = await buildBrain();
  const files = brainVault(brain);

  await rm(VAULT_DIR, { recursive: true, force: true });
  for (const file of files) {
    const goal = path.join(VAULT_DIR, file.pfad);
    await mkdir(path.dirname(goal), { recursive: true });
    await writeFile(goal, file.inhalt, "utf8");
  }

  logger.info(
    { dir: VAULT_DIR, knoten: brain.zahlen.knoten, kanten: brain.zahlen.kanten },
    "Obsidian Vault Generated",
  );
  return VAULT_DIR;
}
