import { projekteImText } from "./projekt-aliasse";
import * as kern from "../../../../lib/lukas-core/src/agent/memory-relevance";
export { queryWords, grundform, boundedMemory } from "../../../../lib/lukas-core/src/agent/memory-relevance";

export const lexicalRelevance = (query: string, text: string) =>
  kern.lexicalRelevance(query, text, projekteImText);
export const relevantEnough = (query: string, text: string, semantic = 0) =>
  kern.relevantEnough(query, text, semantic, projekteImText);
