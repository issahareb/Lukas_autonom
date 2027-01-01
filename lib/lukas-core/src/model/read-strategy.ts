// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
const reads = new Set(["github_read_path","github_search_code","github_list_repos","fetch_url",
  "browse_page","mcp_find_tool","web_search","query_memory","search_memory","computer_status","list_jobs"]);
type Read = {name:string;arguments?:string};
export class ReadStrategy {
  private history:string[] = [];
  private repeats = 0;
  private redirected = new Set<string>();
  reset() { this.history=[]; this.repeats=0; this.redirected.clear(); }
  observe(calls:readonly Read[], texts:readonly string[], failures:readonly boolean[]) {
    if (!calls.length || calls.length !== texts.length || calls.length !== failures.length ||
        calls.some(c=>!reads.has(c.name))) { this.reset(); return []; }
    const signature = createHash("sha256").update(JSON.stringify(calls.map((c,i)=>
      [c.name,c.arguments,failures[i],texts[i]]))).digest("hex");
    const repeat = this.history.includes(signature);
    this.history.push(signature);
    if (this.history.length>6) this.history.shift();
    this.repeats = repeat ? this.repeats+1 : 0;
    if (!repeat) return [];
    if (this.redirected.has(signature)) {
      if (this.repeats!==2) return [];
      return [{role:"system" as const,content:"Replan from the evidence already collected. Identify the missing fact and use a different permitted method. Avoid redundant paid calls. Do not mark the task solved without evidence."}];
    }
    this.redirected.add(signature);
    const action = calls.some(c=>c.name==="mcp_find_tool")
      ? "Use the discovered qualified name and argument schema if applicable. Refine only missing details. Discovery grants no permissions."
      : calls.some(c=>c.name==="browse_page")
      ? "Use the existing page evidence. For missing sections use the relevant offset or another primary source."
      : calls.some(c=>c.name.startsWith("github_"))
      ? "Switch from repeated repository lookups to targeted symbol search or a different relevant path. Compare the actual changes."
      : calls.some(c=>c.name==="web_search" || c.name==="fetch_url")
      ? "Switch to another independent primary source or query. Open a relevant result rather than repeating the search."
      : "Use a different permitted lookup or derive the next step from verified evidence.";
    return [{role:"system" as const,content:"Identical read and result observed again. "+action+
      " Keep the original goal, verify missing facts, respect all permissions and retry when freshness or a changed state requires it."}];
  }
  get stalled() { return this.repeats >= 2; }
}
