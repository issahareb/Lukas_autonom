// SPDX-License-Identifier: AGPL-3.0-only
import { nimbleEnabled } from "@workspace/lukas-core/research/nimble-config";
import { nimbleResearch, type NimbleResearch } from "./nimble-research";
import type { ToolContext } from "./lukas-tools";
import { webSearch } from "./web-search";
import { oneOf, pagePurpose, searchPurpose, SEARCH_AGES, SEARCH_KINDS } from "./search-choice";
import { searchProviders } from "./provider-search";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";
import { fetchUrl } from "./web-reader";

// Never initialize the personal DB when these shared readers run in Cloud.
let research: NimbleResearch | undefined;
export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  const nimble = nimbleEnabled() ? (research ??= nimbleResearch((await import("@workspace/db")).pool)) : undefined;
  switch (name) {
    case "fetch_url":
      return await fetchUrl(
        String(input.url),
        typeof input.offset === "number" ? input.offset : 0,
        typeof input.query === "string" ? input.query : "",
        ctx.observeWeb, nimble, ctx.signal, pagePurpose(input.purpose, ctx.rawUserMessage),
      );
    case "web_search":
      return await webSearch(typeof input.query === "string" ? input.query : "", ctx.observeWeb, {
        kind: oneOf(SEARCH_KINDS, input.kind), age: oneOf(SEARCH_AGES, input.age), thorough: input.thorough === true, message: ctx.rawUserMessage,
        purpose: searchPurpose(input.purpose, ctx.rawUserMessage),
        nimble, providers: nimble ? [] : searchProviders(), signal: ctx.signal, turn: ctx.progressKey });
    default: throw Error("Unregistered module action");
  }
}
