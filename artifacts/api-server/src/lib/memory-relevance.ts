// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { projekteImText } from "./projekt-aliasse";
import * as kern from "../../../../lib/lukas-core/src/agent/memory-relevance";
export { queryWords, grundform, boundedMemory, memoryExcerpt } from "../../../../lib/lukas-core/src/agent/memory-relevance";

export const lexicalRelevance = (query: string, text: string, gewichtung?: (wort: string) => number) =>
  kern.lexicalRelevance(query, text, projekteImText, gewichtung);
export const seltenheit = kern.seltenheit;
export const relevantEnough = (query: string, text: string, semantic = 0) =>
  kern.relevantEnough(query, text, semantic, projekteImText);
