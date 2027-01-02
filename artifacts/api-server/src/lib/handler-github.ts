// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { githubListRepos, githubReadPath, githubSearchCode, proposeCodeChange, readCodeProposal } from "./github-tools";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "github_list_repos":
      return await githubListRepos();
    case "github_search_code":
      return await githubSearchCode(String(input.repo), String(input.query));
    case "github_read_path":
      if(input.pull!==undefined || input.page!==undefined) {
        if(!ctx.iphoneVoice || typeof input.repo!=="string" || input.path || input.paths ||
           !/^(?:[a-z0-9-]{1,39}\/)?[a-z0-9_.-]{1,100}$/i.test(input.repo))throw Error("Expected repository and PR number");
        const {githubRequest,resolveGithubOwner}=await import("./github");
        const {voicePull}=await import("./ai/voice-pull");
        const {owner,repo}=await resolveGithubOwner(input.repo);
        return voicePull(owner,repo,input.pull,input.page??1,path=>githubRequest(path),ctx.signal);
      }
      return await githubReadPath(
        String(input.repo),
        Array.isArray(input.paths)
          ? input.paths.map(String)
          : typeof input.path === "string"
            ? [input.path]
            : [],
      );
    case "read_code_proposal":
      return readCodeProposal(input);
    case "propose_code_change": {
      // The model is not believed here: the arguments come from a generation and are checked before
      // the write access.
      const raw = Array.isArray(input.files) ? input.files : [];
      const files = raw.map((f, i) => {
        const entry = f as { path?: unknown; content?: unknown };
        if (typeof entry?.path !== "string" || !entry.path.trim()) {
          throw new Error(localizedCopy.filesRunToolFilesPathNotMissingText(`${i}`));
        }
        if (typeof entry?.content !== "string") {
          throw new Error(localizedCopy.filesRunToolFilesContentNotMissingText(`${i}`));
        }
        if (entry.path.includes("..")) {
          throw new Error(localizedCopy.filesRunToolFilesPathMustNotContain(`${i}`, `${entry.path}`));
        }
        return { path: entry.path, content: entry.content };
      });
      return await proposeCodeChange(
        String(input.repo),
        String(input.title ?? "").trim() || localizedCopy.runToolImplementationProposalLukas,
        String(input.summary ?? ""),
        String(input.reasoning ?? ""),
        files,
        ctx.conversationId,
      );
    }
    default: throw Error("Unregistered module action");
  }
}
