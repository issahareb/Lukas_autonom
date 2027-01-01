// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { ReadStrategy } from "@workspace/lukas-core/model/read-strategy";
import { createHash } from "node:crypto";
import { isReusableRead, unusableRead } from "./read-outcome";

type Route = { provider: string; model: string; base?:string };
const routeId = (route:Route) => JSON.stringify([route.provider,route.model,route.base]);
type Call = { id: string; name: string };
type Hint = { role: "system"; content: string };

// Owned by exactly one loop. No prompt, tool payload or user data crosses turns.
export class TurnEfficiency {
  private readonly strategy = new ReadStrategy();
  reset() {
    this.strategy.reset();
    this.progress=0;
    this.lookups=0;
    this.priorRound=0;
    this.seen.clear();
    this.handoff.clear();
    this.candidate=undefined;
    this.earlier.clear();
    this.latest=[];
    this.suggested=false;
    this.last=undefined;
  }
  get stalled() { return this.strategy.stalled; }
  private last: string | undefined;
  private readonly seen = new Set<string>();
  private readonly earlier = new Set<string>();
  private latest: string[] = [];
  // Freeze only the IDs, never the text or the authorization. A probe for
  // a skipped fallback must not disturb another model's warm prefix.
  private readonly handoff = new Map<string,ReadonlySet<string>>();
  private candidate?: {key:string; reads:ReadonlySet<string>};
  private progress = 0;
  private lookups = 0;
  private suggested = false;
  private priorRound = 0;

  // Discount only the round-count heuristic during productive retrieval.
  // Never change deadlines, limits, explicit choices or failure escalation.
  routingRound(round: number) {
    this.priorRound = Math.max(this.priorRound, round - Math.min(3, this.progress));
    return this.priorRound;
  }

  forRoute(route: Route, eligible?:ReadonlySet<string>) {
    const key=routeId(route);
    const saved=this.handoff.get(key);
    if (saved) return saved.size ? saved : undefined;
    const reads=new Set<string>();
    if (this.last && key!==this.last) {
      for (const id of this.earlier) if (!eligible || eligible.has(id)) reads.add(id);
    }
    this.candidate={key,reads};
    return reads.size ? reads : undefined;
  }

  observe(route: Route, calls: readonly Call[], answers: readonly string[], failed: readonly boolean[]): Hint[] {
    this.last = routeId(route);
    if (!this.handoff.has(this.last)) {
      this.handoff.set(this.last,this.candidate?.key===this.last ? this.candidate.reads : new Set<string>());
    }
    this.candidate=undefined;
    for (const id of this.latest) this.earlier.add(id);
    this.latest = [];
    const redirect = this.strategy.observe(calls,answers,failed);
    // Mixed batches may contain receipts and mutations. Only individual
    // successful public reads qualify. Never compact an interactive session.
    if (calls.length === answers.length && calls.length === failed.length) {
      this.latest = calls.filter((c,i) => isReusableRead(c.name) &&
        !failed[i] && !unusableRead(answers[i]) && answers[i].trim().length >= 80).map(c => c.id);
      if (calls.some(c => c.name === "mcp_find_tool") && ++this.lookups === 2 && !redirect.length) {
        redirect.push({ role:"system", content:"Nutze bereits gefundene passende Tools mit ihrem vollständigen Namen und Schema. Suche gezielt nach fehlenden Funktionen. Prüfe bei Änderungen erneut. Berechtigungen bleiben erforderlich." });
      }
    }
    const useful = calls.length > 0 && calls.length === answers.length && calls.length === failed.length &&
      calls.every((c,i) => isReusableRead(c.name) && c.name !== "browse_page" &&
        !failed[i] && !unusableRead(answers[i]) && answers[i].trim().length >= 80);
    if (!useful || redirect.length) { this.progress = 0; return redirect; }
    let novel = false;
    for (const answer of answers) {
      const digest = createHash("sha256").update(answer).digest("hex");
      if (!this.seen.has(digest)) novel = true;
      this.seen.add(digest);
    }
    this.progress = novel ? this.progress + 1 : 0;
    if (this.suggested || this.progress < 2 || calls.length !== 1) return [];
    this.suggested = true;
    const hint = calls[0].name === "github_read_path"
      ? "Für unabhängige Dateien desselben Repos github_read_path mit paths bündeln. Vollständigkeit kontrollieren und gekürzte Stellen gezielt nachlesen."
      : "Offene unabhängige Leseabfragen gemeinsam anfordern. Bereits belegte Fragen nur bei Bedarf erneut prüfen. Abhängige Schritte und Verifikation separat ausführen.";
    return [{role:"system",content:hint}];
  }
}
