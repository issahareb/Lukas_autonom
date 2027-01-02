// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { githubRequest, resolveGithubOwner, ownRepoRef } from "./github";
import { createProposal, getProposal } from "./proposals";

export async function githubListRepos(): Promise<string> {
  const repos = (await githubRequest(
    "/user/repos?per_page=100&sort=updated",
  )) as Array<{
    full_name: string;
    private: boolean;
    description: string | null;
    language: string | null;
    updated_at: string;
  }>;
  if (repos.length === 0) return localizedCopy.githubListReposNoReposFound;
  return repos
    .map(
      (r) =>
        `- ${r.full_name}${r.private ? " (private)" : ""}: ${r.description ?? localizedCopy.joinGithubListNoDescription} [${r.language ?? "?"}] — zuletzt aktualisiert ${r.updated_at}`,
    )
    .join("\n");
}

// Bound the amount of repository text added to the next model request.
const GITHUB_READ_BUDGET = 18000;
const GITHUB_MAX_PATHS = 6;

/** A file or directory. The caller has resolved the owner and branch. */
async function readOnePath(
  owner: string,
  repo: string,
  ref: string | null,
  path: string,
  budget: number,
): Promise<string> {
  const cleanPath = path.replace(/^\/+/, "");
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const url = `/repos/${owner}/${repo}/contents${cleanPath ? "/" + cleanPath.split("/").map(encodeURIComponent).join("/") : ""}${query}`;
  const data = await githubRequest(url);

  if (Array.isArray(data)) {
    const entries = data as Array<{ type: string; name: string }>;
    return (
      `Directory ${cleanPath || "/"} in ${owner}/${repo}${ref ? ` (Branch ${ref})` : ""}:\n` +
      entries
        .map((e) => `- ${e.type === "dir" ? "[dir] " : ""}${e.name}`)
        .join("\n")
    );
  }

  const file = data as { type: string; content?: string; encoding?: string };
  if (file.type !== "file" || !file.content) {
    throw new Error(localizedCopy.readOnePathNoFileContentAvailablePossibly);
  }
  const content = Buffer.from(
    file.content,
    file.encoding === "base64" ? "base64" : "utf-8",
  ).toString("utf-8");
  return content.length > budget
    ? content.slice(0, budget) + localizedCopy.readOnePathAbbreviated
    : content;
}

// Fetch independent paths concurrently within a single response budget.
export async function githubReadPath(
  repoInput: string,
  pathsValue: string[],
): Promise<string> {
  const { owner, repo } = await resolveGithubOwner(repoInput);
  const ref = ownRepoRef(repo);

  // The endpoint resolves leading slashes identically. Count unique paths
  // before assigning per-file space. Preserve case and caller ordering.
  const unique = new Set((pathsValue.length ? pathsValue : [""]).map(path => {
    const cleanPath = path.replace(/^\/+/, "");
    return cleanPath;
  }));
  const list = [...unique].slice(
    0,
    GITHUB_MAX_PATHS,
  );
  const perFile = Math.max(1500, Math.floor(GITHUB_READ_BUDGET / list.length));

  if (list.length === 1) {
    return await readOnePath(owner, repo, ref, list[0], GITHUB_READ_BUDGET);
  }

  const results = await Promise.all(
    list.map(async (pathValue) => {
      try {
        return {
          path: pathValue,
          text: await readOnePath(owner, repo, ref, pathValue, perFile),
        };
      } catch (err) {
        return {
          path: pathValue,
          text: localizedCopy.resultsError(
            `${err instanceof Error ? err.message : String(err)}`,
          ),
        };
      }
    }),
  );

  return results
    .map((e) => `───── ${e.path || "/"} ─────\n${e.text}`)
    .join("\n\n");
}

// Store a proposal for review. Only a separate decision can apply it.
export async function proposeCodeChange(
  repoInput: string,
  title: string,
  summary: string,
  reasoning: string,
  files: Array<{ path: string; content: string }>,
  conversationId?: number,
): Promise<string> {
  if (files.length === 0)
    throw new Error(localizedCopy.proposeCodeChangeNoFilesSpecified);
  const proposal = await createProposal({
    conversationId,
    repo: repoInput,
    title,
    summary,
    reasoning,
    files,
  });

  return (
    localizedCopy.proposeCodeChangeProposalNowBetreibersDashboardUnder(
      `${proposal.id}`,
    ) +
    `Title: ${title}\n` +
    `Affected files: ${files.map((f) => f.path).join(", ")}\n\n` +
    localizedCopy.proposeCodeChangeNothingHasBeenChangedYet +
    localizedCopy.proposeCodeChangeSendProposalBackComment +
    localizedCopy.proposeCodeChangeTechnicalTermsWhatSaysWhy
  );
}

/** A proposal decision and a GitHub merge are two separate observations. */
export async function readCodeProposal(
  input: Record<string, unknown>,
): Promise<string> {
  const { id, path, offset = 0, checkGithub = false } = input;
  if (
    Object.keys(input).some(
      (k) => !["id", "path", "offset", "checkGithub"].includes(k),
    ) ||
    typeof id !== "number" ||
    !Number.isInteger(id) ||
    id < 1 ||
    id > 2147483647 ||
    typeof offset !== "number" ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (path === undefined
      ? offset !== 0
      : typeof path !== "string" || !path.trim()) ||
    typeof checkGithub !== "boolean"
  ) {
    throw Error(
      "Expected a positive proposal ID, optional exact path, character offset and checkGithub flag.",
    );
  }
  const row = await getProposal(id);
  if (!row) return JSON.stringify({ id, found: false });
  const selected =
    path === undefined ? [] : row.files.filter((f) => f.path === path);
  if (path !== undefined && selected.length !== 1)
    throw Error("Expected one exact stored proposal path.");
  const file = selected[0];
  if (file && offset > file.content.length)
    throw Error("Offset exceeds proposed file length.");
  const end = file ? Math.min(file.content.length, offset + 8000) : 0;

  // Never fetch a URL supplied by the model or follow a stored arbitrary link.
  const match = row.pullRequestUrl?.match(
    /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/pull\/([1-9]\d*)$/i,
  );
  let github = row.pullRequestUrl ? "not_checked" : "no_link_recorded";
  if (checkGithub && row.pullRequestUrl) {
    github = "unknown";
    if (
      match &&
      ![".", ".."].includes(match[2]) &&
      [match[2], match[1] + "/" + match[2]].some(
        (repo) => repo.toLowerCase() === row.repo.toLowerCase(),
      )
    ) {
      try {
        const pr = (await githubRequest(
          `/repos/${match[1]}/${match[2]}/pulls/${match[3]}`,
        )) as {
          state?: string;
          merged?: boolean;
          html_url?: string;
        };
        if (
          pr.html_url === row.pullRequestUrl &&
          typeof pr.merged === "boolean"
        ) {
          if (pr.merged) github = "merged";
          else if (pr.state === "closed") github = "closed_unmerged";
          else if (pr.state === "open") github = "open";
        }
      } catch {
        // Keep the recorded decision usable when GitHub is unavailable.
      }
    }
  }
  return JSON.stringify({
    id,
    found: true,
    repo: row.repo,
    decision: row.status,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    title: row.title.slice(0, 300),
    summary: row.summary.slice(0, 2400),
    reasoning: row.reasoning.slice(0, 1600),
    comment: row.comment?.slice(0, 1600),
    previousAttemptFailed: row.status === "pending" && !!row.appliedResult,
    branch: row.branchName,
    baseCommit: row.baseCommit,
    pullRequestUrl: match?.[0] ?? null,
    github,
    files: row.files
      .slice(0, 30)
      .map((f) => ({ path: f.path.slice(0, 500), length: f.content.length })),
    fileCount: row.files.length,
    proposedFile: file && {
      path: file.path,
      offset,
      content: file.content.slice(offset, end),
      nextOffset: end < file.content.length ? end : null,
    },
  });
}

export async function githubSearchCode(
  repoInput: string,
  query: string,
): Promise<string> {
  const { owner, repo } = await resolveGithubOwner(repoInput);
  const q = `${query} repo:${owner}/${repo}`;
  const data = (await githubRequest(
    `/search/code?q=${encodeURIComponent(q)}`,
  )) as {
    items: Array<{ path: string }>;
  };

  /* Code search covers only the default branch. A miss cannot rule out
   * matching code on the configured review branch.
   */
  const ownRef = ownRepoRef(repo);
  let disclaimer = "";
  if (ownRef) {
    const repoInfo = (await githubRequest(`/repos/${owner}/${repo}`)) as {
      default_branch: string;
    };
    if (repoInfo.default_branch !== ownRef) {
      disclaimer =
        localizedCopy.githubSearchCodeImportantSearchOnlySearchesBranch(
          `${repoInfo.default_branch}`,
        ) +
        localizedCopy.githubSearchCodeGitHubRestrictionNotConfigurable +
        localizedCopy.githubSearchCodeButNoHitsDoesNot(`${ownRef}`) +
        localizedCopy.githubSearchCodeButJustDoesNotStand +
        localizedCopy.githubSearchCodeCodeGithubReadPathConcrete +
        localizedCopy.githubSearchCodeDirectoryListing;
    }
  }

  if (!data.items || data.items.length === 0)
    return disclaimer + localizedCopy.githubSearchCodeNoHits;
  return (
    disclaimer +
    data.items
      .slice(0, 15)
      .map((it) => `- ${it.path}`)
      .join("\n")
  );
}
