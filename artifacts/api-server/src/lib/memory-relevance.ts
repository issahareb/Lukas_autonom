// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { projectsInText } from "./project-aliases";
import * as core from "../../../../lib/lukas-core/src/agent/memory-relevance";
export { queryWords, stem, stem as grundform, boundedMemory, memoryExcerpt } from "../../../../lib/lukas-core/src/agent/memory-relevance";

export const prepareMemoryQuery = (query: string) => core.prepareMemoryQuery(query, projectsInText);
export const lexicalRelevance = (query: string, text: string, weight?: (word: string) => number) =>
  core.lexicalRelevance(query, text, projectsInText, weight);
export const rarity = core.rarity;
export const relevantEnough = (query: string, text: string, semantic = 0) =>
  core.relevantEnough(query, text, semantic, projectsInText);

// Preserve the existing module API for consumers.
export { rarity as seltenheit };
