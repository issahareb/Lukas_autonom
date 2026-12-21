// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libProposalsMessages as copy } from "../locales/de";
import { libProposalsMessages as githubCopy } from "../locales/en";
import {
  db,
  codeProposals,
  type CodeProposal,
  type ProposalFile,
  type ProposalSubmission,
} from "@workspace/db";
import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import { githubRequest, resolveGithubOwner, selfBranch } from "./github";
import { logger } from "./logger";
import { betreiberName as operatorName } from "./operator";

export const targetBranch = selfBranch;
export type Decision = "accept" | "reject" | "revision";
export class ProposalConflict extends Error {}
export class ProposalMissing extends Error {}
type Conflict = { pfad: string; grund: string };

const proposalBranch = (id: number) => `lukas/vorschlag-${id}`;
const claimInterval = 10 * 60_000;

function validRepository(name: string) {
  return (
    /^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(name) &&
    ![".", ".."].includes(name.split("/")[1])
  );
}

async function repositoryFor(name: string) {
  if (name.includes("/") && !validRepository(name))
    throw new Error("Invalid repository");
  const { owner, repo } = await resolveGithubOwner(name);
  if (!validRepository(`${owner}/${repo}`))
    throw new Error("Invalid repository");
  return `${owner}/${repo}`;
}

async function currentSha(
  repository: string,
  file: string,
  branch: string | null,
): Promise<string | null> {
  const segments = file.split("/");
  if (segments.some((s) => !s || s === "." || s === ".."))
    throw new Error("Invalid proposal file path");
  const path = segments.map(encodeURIComponent).join("/");
  const query = branch ? `?ref=${encodeURIComponent(branch)}` : "";
  try {
    const existing = (await githubRequest(
      `/repos/${repository}/contents/${path}${query}`,
    )) as { sha?: string };
    if (!existing?.sha || typeof existing.sha !== "string")
      throw new Error("Missing file metadata");
    return existing.sha;
  } catch (error) {
    // A rate limit, missing credentials or a transient error cannot establish absence.
    if ((error as { status?: number })?.status === 404) return null;
    throw error;
  }
}

async function resolveTarget(repository: string) {
  const configured = targetBranch();
  if (configured) return configured;
  const { default_branch: target } = (await githubRequest(
    `/repos/${repository}`,
  )) as { default_branch?: string };
  if (typeof target !== "string" || !target)
    throw new Error(copy.headerCommitDefaultBranchDoesNotHave);
  return target;
}

async function headerCommit(
  repository: string,
  target: string,
): Promise<string> {
  const root = `/repos/${repository}`;
  const ref = (await githubRequest(
    `${root}/git/ref/heads/${encodeURIComponent(target)}`,
  )) as { object?: { sha?: string } };
  if (!ref?.object?.sha)
    throw new Error(copy.headerCommitBranchDoesNotHaveHead(target));
  return ref.object.sha;
}

export async function createProposal(args: {
  conversationId?: number;
  repo: string;
  title: string;
  summary: string;
  reasoning: string;
  files: ProposalFile[];
}): Promise<CodeProposal> {
  // Save the parent before reading the files. A later branch movement must not replace it.
  const repository = await repositoryFor(args.repo);
  const branch = await resolveTarget(repository);
  const baseCommit = await headerCommit(repository, branch);
  const files: ProposalFile[] = [];
  for (const file of args.files) {
    const path = file.path.replace(/^\/+/, "");
    files.push({
      ...file,
      path,
      baseSha: await currentSha(repository, path, baseCommit),
    });
  }
  const [row] = await db
    .insert(codeProposals)
    .values({
      ...args,
      repo: repository,
      baseBranch: branch,
      files,
      baseCommit,
      status: "pending",
    })
    .returning();
  logger.info(
    { proposalId: row.id, files: files.length },
    "Code proposal created",
  );
  return row;
}

/** Releases that recorded a branch and the final decision in separate
 * transactions could leave a pending row after GitHub confirmed the write. */
function observed(row: CodeProposal): CodeProposal {
  return row.status === "pending" &&
    (row.branchName != null ||
      row.pullRequestUrl != null ||
      row.submission != null)
    ? { ...row, status: "uncertain" }
    : row;
}

export async function listProposals(): Promise<CodeProposal[]> {
  const rows = await db
    .select()
    .from(codeProposals)
    .orderBy(desc(codeProposals.createdAt))
    .limit(100);
  return rows.map(observed);
}

export async function getProposal(id: number): Promise<CodeProposal | null> {
  const [row] = await db
    .select()
    .from(codeProposals)
    .where(eq(codeProposals.id, id));
  return row ? observed(row) : null;
}

async function checkFreshness(
  proposal: CodeProposal,
  repository: string,
  target: string | null,
): Promise<Conflict[]> {
  const conflicts: Conflict[] = [];
  for (const file of proposal.files) {
    // A historical proposal without a per-file base must be reviewed again.
    const path = file.path.replace(/^\/+/, "");
    const now = await currentSha(repository, path, target);
    if (file.baseSha === now) continue;
    conflicts.push({
      pfad: path,
      grund:
        file.baseSha === null
          ? copy.grundCheckFreshnessFileDidNotExistTime
          : now === null
            ? copy.grundCheckFreshnessFileHasSinceBeenDeleted
            : copy.grundCheckFreshnessFileHasBeenChangedSince,
    });
  }
  return conflicts;
}

function rationaleFor(conflicts: Conflict[]) {
  return (
    copy.rationaleDecideProposalNotAdoptedProposalNoLonger +
    conflicts.map((item) => `- ${item.pfad}: ${item.grund}`).join("\n") +
    copy.rationaleDecideProposalContainsFullFileContentsThat +
    copy.rationaleDecideProposalOverwriteEverythingThatHasHappened +
    copy.rationaleDecideProposalLukasReReadAffectedFiles +
    copy.rationaleDecideProposalWriteCurrentStatusAgain
  );
}

type Condition = ReturnType<typeof eq>;

/** One conditional update also arbitrates between different server processes.
 * Never keep a database lock or a transaction open while contacting GitHub. */
async function change(
  row: CodeProposal,
  values: Partial<CodeProposal>,
  ...conditions: Condition[]
) {
  const [saved] = await db
    .update(codeProposals)
    .set(values)
    .where(
      and(
        eq(codeProposals.id, row.id),
        eq(codeProposals.status, row.status),
        ...(row.status === "pending"
          ? [
              isNull(codeProposals.branchName),
              isNull(codeProposals.pullRequestUrl),
              isNull(codeProposals.submission),
            ]
          : []),
        ...conditions,
      ),
    )
    .returning();
  if (!saved) throw new ProposalConflict();
  return saved;
}

function matchesRef(data: unknown, receipt: ProposalSubmission) {
  const value = data as {
    ref?: string;
    object?: { sha?: string; type?: string };
  };
  return (
    value?.ref === `refs/heads/${receipt.branch}` &&
    value.object?.sha === receipt.commit &&
    (value.object?.type == null || value.object.type === "commit")
  );
}

function pullUrl(data: unknown, receipt: ProposalSubmission): string | null {
  const value = data as {
    html_url?: string;
    number?: number;
    head?: { sha?: string; ref?: string; repo?: { full_name?: string } };
    base?: { ref?: string; repo?: { full_name?: string } };
  };
  if (
    !value ||
    typeof value.number !== "number" ||
    !Number.isSafeInteger(value.number) ||
    value.number < 1
  )
    return null;
  const url = `https://github.com/${receipt.repository}/pull/${value.number}`;
  if (
    value.html_url?.toLowerCase() !== url.toLowerCase() ||
    value.head?.ref !== receipt.branch ||
    value.head.sha !== receipt.commit ||
    (receipt.target && value.base?.ref !== receipt.target)
  )
    return null;
  for (const side of [value.head, value.base]) {
    if (
      side?.repo?.full_name?.toLowerCase() !== receipt.repository.toLowerCase()
    )
      return null;
  }
  return url;
}

/** Tree and commit creation alone publish no branch. The stored commit
 * identifies the exact reference to look up if its acknowledgement is lost. */
async function buildSubmission(
  proposal: CodeProposal,
  repository: string,
  target: string,
): Promise<ProposalSubmission> {
  const root = `/repos/${repository}/git`;
  const basis = proposal.baseCommit ?? (await headerCommit(repository, target));
  const parent = (await githubRequest(`${root}/commits/${basis}`)) as {
    tree?: { sha?: string };
  };
  if (!parent?.tree?.sha) throw new Error("Missing parent tree");
  const tree = (await githubRequest(root + "/trees", {
    method: "POST",
    body: {
      base_tree: parent.tree.sha,
      tree: proposal.files.map((f) => ({
        path: f.path.replace(/^\/+/, ""),
        mode: "100644",
        type: "blob",
        content: f.content,
      })),
    },
  })) as { sha?: string };
  if (!tree?.sha) throw new Error("Missing proposal tree");
  const commit = (await githubRequest(root + "/commits", {
    method: "POST",
    body: {
      message:
        `${proposal.title}\n\n${proposal.summary}\n\n` +
        githubCopy.bodyProposalLukasAdopted(
          String(proposal.id),
          operatorName(),
        ),
      tree: tree.sha,
      parents: [basis],
    },
  })) as { sha?: string };
  if (!commit?.sha || !/^[0-9a-f]{40}$/i.test(commit.sha))
    throw new Error("Missing proposal commit");
  return {
    repository,
    target,
    branch: proposalBranch(proposal.id),
    commit: commit.sha,
  };
}

function accepted(
  row: CodeProposal,
  receipt: ProposalSubmission,
  url: string | null,
) {
  const hint = !row.baseCommit
    ? copy.basisHintApplyNoteProposalWasMadeBefore +
      copy.basisHintApplyWasBuiltAgainstCurrentState
    : "";
  const evidence =
    copy.applyProposalTakenOverCommitFileS(
      receipt.branch,
      String(row.files.length),
      row.files.map((f) => f.path).join(", "),
    ) +
    (url ? `\n\nPull Request: ${url}` : "\n\n" + copy.pullUnconfirmed) +
    hint;
  return change(
    row,
    {
      status: "accepted",
      appliedResult: evidence,
      branchName: receipt.branch,
      pullRequestUrl: url,
    },
    eq(codeProposals.submission, receipt),
  );
}

async function publish(row: CodeProposal, receipt: ProposalSubmission) {
  const root = `/repos/${receipt.repository}`;
  try {
    const ref = await githubRequest(root + "/git/refs", {
      method: "POST",
      body: {
        ref: `refs/heads/${receipt.branch}`,
        sha: receipt.commit,
      },
    });
    if (!matchesRef(ref, receipt)) throw new Error("Unconfirmed reference");
  } catch {
    // A timeout may follow a successful write. The original intent remains on file.
    logger.warn(
      { proposalId: row.id },
      "Check the proposal branch before taking another action",
    );
    return change(
      row,
      { status: "uncertain", appliedResult: copy.referenceUnconfirmed },
      eq(codeProposals.submission, receipt),
    );
  }
  let url: string | null = null;
  try {
    const pr = await githubRequest(root + "/pulls", {
      method: "POST",
      body: {
        title: row.title,
        head: receipt.branch,
        ...(receipt.target ? { base: receipt.target } : {}),
        body:
          githubCopy.bodyBodyWhy(row.summary, row.reasoning) +
          githubCopy.bodyBodyProposalAdoptedDashboard(String(row.id)) +
          `Basis: \`${(row.baseCommit ?? receipt.commit).slice(0, 7)}\``,
      },
    });
    url = pullUrl(pr, receipt);
  } catch {
    logger.warn(
      { proposalId: row.id },
      "Proposal branch confirmed, pull request unconfirmed",
    );
  }
  return accepted(row, receipt, url);
}

export async function decideProposal(
  id: number,
  decision: Decision,
  comment?: string,
  displayedTarget?: string | null,
): Promise<CodeProposal> {
  const proposal = await getProposal(id);
  if (!proposal) throw new ProposalMissing();
  if (proposal.status !== "pending") throw new ProposalConflict();
  const decisionFields = { comment: comment ?? null, decidedAt: new Date() };
  if (decision !== "accept") {
    return change(proposal, {
      ...decisionFields,
      status: decision === "reject" ? "rejected" : "revision",
    });
  }
  const visible = proposal.baseBranch ?? targetBranch();
  if (displayedTarget !== undefined && displayedTarget !== visible)
    throw new ProposalConflict();
  const repository = await repositoryFor(proposal.repo);
  const target = await resolveTarget(repository);
  if (visible != null && target !== visible) throw new ProposalConflict();
  const conflicts = await checkFreshness(proposal, repository, target);
  if (conflicts.length) {
    const rationale = rationaleFor(conflicts);
    return change(proposal, {
      status: "revision",
      comment: [comment, rationale].filter(Boolean).join("\n\n"),
      appliedResult: rationale,
      decidedAt: new Date(),
    });
  }
  const requestedAt = new Date();
  const claimed = await change(
    proposal,
    {
      ...decisionFields,
      status: "applying",
      decidedAt: requestedAt,
      appliedResult: null,
    },
    isNull(codeProposals.submission),
  );
  const owned = [
    eq(codeProposals.decidedAt, requestedAt),
    isNull(codeProposals.submission),
  ];
  let receipt: ProposalSubmission;
  try {
    receipt = await buildSubmission(claimed, repository, target);
  } catch (error) {
    // No reference was requested. Explicit operator action will be needed to try again.
    await change(
      claimed,
      {
        status: "pending",
        decidedAt: null,
        appliedResult: copy.preparationFailed,
      },
      ...owned,
    );
    throw error;
  }
  const recorded = await change(claimed, { submission: receipt }, ...owned);
  return publish(recorded, receipt);
}

/** Operator-only reconciliation. Only GET is permitted at GitHub. The browser
 * supplies the local ID, never a repository, reference, commit or URL. */
export async function checkProposal(id: number): Promise<CodeProposal> {
  const row = await getProposal(id);
  if (!row) throw new ProposalMissing();
  const cutoff = new Date(Date.now() - claimInterval);
  const interrupted =
    row.status === "applying" && row.decidedAt && row.decidedAt < cutoff;
  const missingLink = row.status === "accepted" && !row.pullRequestUrl;
  if (!interrupted && row.status !== "uncertain" && !missingLink)
    throw new ProposalConflict();
  const receipt = row.submission;
  if (!receipt) {
    // The branch call cannot start until the intent is saved. Invalidate the
    // old claim atomically so a suspended worker cannot publish after release.
    if (!interrupted) throw new ProposalConflict();
    return change(
      row,
      { status: "pending", decidedAt: null, appliedResult: null },
      isNull(codeProposals.submission),
      lt(codeProposals.decidedAt, cutoff),
    );
  }
  if (
    !validRepository(receipt.repository) ||
    receipt.repository.toLowerCase() !==
      (await repositoryFor(row.repo)).toLowerCase() ||
    (row.baseBranch != null && receipt.target !== row.baseBranch) ||
    receipt.branch !== proposalBranch(id) ||
    !/^[0-9a-f]{40}$/i.test(receipt.commit)
  )
    throw new ProposalConflict();
  const root = `/repos/${receipt.repository}`;
  const ref = await githubRequest(`${root}/git/ref/heads/${receipt.branch}`);
  if (!matchesRef(ref, receipt)) throw new ProposalConflict();
  const query = new URLSearchParams({
    head: receipt.repository.split("/")[0] + ":" + receipt.branch,
    state: "all",
  });
  if (receipt.target) query.set("base", receipt.target);
  let link: string | null = null;
  try {
    const pulls = await githubRequest(`${root}/pulls?${query}`);
    if (Array.isArray(pulls) && pulls.length === 1)
      link = pullUrl(pulls[0], receipt);
  } catch {
    logger.warn(
      { proposalId: id },
      "Unable to confirm a pull request for a verified branch",
    );
  }
  if (missingLink && !link) throw new ProposalConflict();
  return accepted(row, receipt, link);
}

/*
 * What Lukas experiences in the system prompt about his own advances. Without that, he would never
 * notice that Operator sent something back or rejected — he would make the same suggestion over and
 * over again.
 */
export async function getProposalContext(): Promise<string> {
  const rows = await db
    .select()
    .from(codeProposals)
    .where(inArray(codeProposals.status, ["pending", "revision"]))
    .orderBy(desc(codeProposals.createdAt))
    .limit(10);
  if (rows.length === 0) return "";

  const lines = rows
    .map(observed)
    .filter((r) => r.status !== "uncertain")
    .map((r) => {
      if (r.status === "revision") {
        return (
          copy.linesGetProposalBetreiberHasSentBackCommented(
            `${r.id}`,
            `${r.title}`,
          ) +
          `"${(r.comment ?? "").slice(0, 400)}" ` +
          copy.linesGetProposalWorkCommentReSendProposal
        );
      }
      return copy.linesGetProposalDashboardWaitingBetreibersDecision(
        `${r.id}`,
        `${r.title}`,
      );
    });

  return lines.length ? [copy.pendingCodeChanges, ...lines].join("\n") : "";
}

// Preserve the existing module API for consumers.
export type { Conflict as Konflikt };
