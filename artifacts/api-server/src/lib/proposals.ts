// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db } from "@workspace/db";
import { codeProposals, type CodeProposal, type ProposalFile } from "@workspace/db";
import { desc, eq, inArray } from "drizzle-orm";
import { githubRequest, resolveGithubOwner, selfBranch } from "./github";
import { logger } from "./logger";
import { betreiberName as operatorName } from "./operator";

/*
 * Lukas' code proposition. The path is intentionally short: Lukas creates a suggestion, Operator
 * reads it in the dashboard in normal language and decides there. No branch, no pull request, no
 * change to GitHub. It's only when we accept that something is written at all — before that, the
 * proposal is only in our own database, so creating it doesn't need separate approval: the proposal
 * itself can't break anything, and the decision about it IS approval.
 */

// Branch on which an assumed change is written — the same one that Lukas also uses when reading his
// own code (lib/github.ts).
export const targetBranch = selfBranch;

/**
 * The current blob SHA of a file on the target branch. `zero` if the file does not (yet) exist
 * there.
 */
async function currentSha(
  owner: string,
  repo: string,
  pathValue: string,
  branch: string | null,
): Promise<string | null> {
  const apiPath = `/repos/${owner}/${repo}/contents/${pathValue
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
  try {
    const query = branch ? `?ref=${encodeURIComponent(branch)}` : "";
    const existing = (await githubRequest(`${apiPath}${query}`)) as { sha?: string };
    return existing?.sha ?? null;
  } catch {
    return null; // File is not yet
  }
}

export async function createProposal(args: {
  conversationId?: number;
  repo: string;
  title: string;
  summary: string;
  reasoning: string;
  files: ProposalFile[];
}): Promise<CodeProposal> {
  /*
   * Stick to what state this proposal is written against. Without that, a later adopted proposal
   * tacitly overwrites everything that has happened to the same file in the meantime — the content
   * is the full old file content plus Lukas’ change.
   */
  const { owner, repo } = await resolveGithubOwner(args.repo);
  const branch = targetBranch();
  const files: ProposalFile[] = [];
  for (const file of args.files) {
    const pathValue = file.path.replace(/^\/+/, "");
    files.push({
      ...file,
      path: pathValue,
      baseSha: await currentSha(owner, repo, pathValue, branch),
    });
  }

  /*
   * The Blob-SHA says if ONE file has changed, the base commit says against which overall score the
   * proposal is written — and that's exactly what the parent of the commit will be when accepting.
   * If it does not allow itself to be determined, the proposal is nevertheless created: a proposal
   * without a basis is better than no one at all, the acceptance then announces.
   */
  let baseCommit: string | null = null;
  try {
    baseCommit = await headerCommit(owner, repo, branch);
  } catch (err) {
    logger.warn({ err }, "Basiccommit not determinable — proposal without basis");
  }

  const [row] = await db
    .insert(codeProposals)
    .values({
      conversationId: args.conversationId ?? null,
      repo: args.repo,
      title: args.title,
      summary: args.summary,
      reasoning: args.reasoning,
      files,
      baseCommit,
      status: "pending",
    })
    .returning();
  logger.info({ proposalId: row.id, files: args.files.length }, "Code proposal created");
  return row;
}

export async function listProposals(): Promise<CodeProposal[]> {
  return db.select().from(codeProposals).orderBy(desc(codeProposals.createdAt)).limit(100);
}

export async function getProposal(id: number): Promise<CodeProposal | null> {
  const [row] = await db.select().from(codeProposals).where(eq(codeProposals.id, id));
  return row ?? null;
}

/** A file that has changed since the proposal. */
type Conflict = { pfad: string; grund: string };

/*
 * Is the proposal still up to date? That's the check that was missing. One proposal contains the
 * FULL new file content — written against the state of the day. If it is accepted later and the file
 * has changed in the meantime, then the interim is lost without anyone noticing, and so when it was
 * accepted, suggestion #3 removed a line that had just been added.
 */
async function checkFreshness(proposal: CodeProposal): Promise<Conflict[]> {
  const { owner, repo } = await resolveGithubOwner(proposal.repo);
  const branch = targetBranch();
  const conflicts: Conflict[] = [];

  for (const file of proposal.files) {
    const pathValue = file.path.replace(/^\/+/, "");
    const now = await currentSha(owner, repo, pathValue, branch);

    // Old propositions have no baseSha — then no examination is possible.
    if (file.baseSha === undefined) continue;

    if ((file.baseSha ?? null) === now) continue;

    conflicts.push({
      pfad: pathValue,
      grund:
        file.baseSha === null
          ? "Die Datei gab es beim Vorschlag noch nicht, inzwischen schon."
          : now === null
            ? "Die Datei wurde inzwischen gelöscht."
            : "Die Datei wurde seit dem Vorschlag geändert.",
    });
  }

  return conflicts;
}

/** The commit on which the target branch is currently standing. */
async function headerCommit(owner: string, repo: string, branch: string | null): Promise<string> {
  if (branch) {
    const ref = (await githubRequest(
      `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
    )) as { object?: { sha?: string } };
    if (!ref?.object?.sha) throw new Error(`Branch ${branch} hat keinen Kopf-Commit.`);
    return ref.object.sha;
  }
  const info = (await githubRequest(`/repos/${owner}/${repo}`)) as { default_branch?: string };
  const ref = (await githubRequest(
    `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(info.default_branch ?? "main")}`,
  )) as { object?: { sha?: string } };
  if (!ref?.object?.sha) throw new Error("Default-Branch hat keinen Kopf-Commit.");
  return ref.object.sha;
}

/*
 * Applying adopted suggestion: ONE commit, own branch, pull request. WHY NOT MORE FATE FOR FATEI.
 * The Contents API writes one file per call and thus one commit. If the third failed, the first two
 * were already written — a state that no one has decided, and no one from which one comes back
 * clean. Before that, writing got the CURRENT Blob-SHA and wrote against it, and anyone who changed
 * anything between exam and writing was overwritten — the exam before that didn't help, because
 * there was a window between it and writing. Now the parent of the commit is fixed: basecommit. Once
 * the target branch has continued, the pull request cannot merge readily and says so. WHY A PULL
 * REQUEST STAKE DIRECTLY ON THE GOAL BRANK. Because a conflict is visible there, instead of either
 * failing or overtaking something when writing. It's still decided in the dashboard; the pull
 * request is the proof, not the decision-making process. The four steps of the Git Data API build up
 * one after the other. If one breaks down, nothing has happened at the target branch: Tree and
 * commit do not hang on any branch unless the reference is there.
 */
async function applyProposal(proposal: CodeProposal): Promise<string> {
  const { owner, repo } = await resolveGithubOwner(proposal.repo);
  const branch = targetBranch();

  const basis = proposal.baseCommit ?? (await headerCommit(owner, repo, branch));
  const withoutBasis = !proposal.baseCommit;

  // Tree with ALL files at once, on the tree of the basic commit.
  const basisCommit = (await githubRequest(`/repos/${owner}/${repo}/git/commits/${basis}`)) as {
    tree?: { sha?: string };
  };
  if (!basisCommit?.tree?.sha) {
    throw new Error(
      `Der Basiscommit ${basis.slice(0, 7)} ist nicht mehr auffindbar. ` +
        "Der Vorschlag muss neu erstellt werden.",
    );
  }

  const baum = (await githubRequest(`/repos/${owner}/${repo}/git/trees`, {
    method: "POST",
    body: {
      base_tree: basisCommit.tree.sha,
      tree: proposal.files.map((f) => ({
        path: f.path.replace(/^\/+/, ""),
        mode: "100644",
        type: "blob",
        content: f.content,
      })),
    },
  })) as { sha?: string };
  if (!baum?.sha) throw new Error("GitHub hat keinen Baum zurueckgegeben.");

  // A commit, parent is exactly the basic commit.
  const commit = (await githubRequest(`/repos/${owner}/${repo}/git/commits`, {
    method: "POST",
    body: {
      message:
        `${proposal.title}\n\n${proposal.summary}\n\n` +
        `Vorschlag #${proposal.id} von Lukas, angenommen von ${operatorName()}.`,
      tree: baum.sha,
      parents: [basis],
    },
  })) as { sha?: string; html_url?: string };
  if (!commit?.sha) throw new Error("GitHub hat keinen Commit zurueckgegeben.");

  // It's only here that the change becomes visible at all.
  const proposalBranch = `lukas/vorschlag-${proposal.id}`;
  await githubRequest(`/repos/${owner}/${repo}/git/refs`, {
    method: "POST",
    body: { ref: `refs/heads/${proposalBranch}`, sha: commit.sha },
  });

  // Pull Request. If that goes wrong (lack of rights, branch rule), the branch still stops — the
  // work is not lost, it just needs a handle. So this is not a hard break.
  const goal = branch ?? undefined;
  let prUrl: string | null = null;
  let prHint = "";
  try {
    const pr = (await githubRequest(`/repos/${owner}/${repo}/pulls`, {
      method: "POST",
      body: {
        title: proposal.title,
        head: proposalBranch,
        ...(goal ? { base: goal } : {}),
        body:
          `${proposal.summary}\n\n**Warum:** ${proposal.reasoning}\n\n` +
          `Vorschlag #${proposal.id}, im Dashboard angenommen.\n` +
          `Basis: \`${basis.slice(0, 7)}\``,
      },
    })) as { html_url?: string; mergeable?: boolean };
    prUrl = pr?.html_url ?? null;
  } catch (err) {
    prHint =
      `\n\nDer Pull Request liess sich nicht anlegen (${(err as Error).message}). ` +
      `Der Branch \`${proposalBranch}\` steht aber — von dort aus ist alles erhalten.`;
  }

  await db
    .update(codeProposals)
    .set({ branchName: proposalBranch, pullRequestUrl: prUrl })
    .where(eq(codeProposals.id, proposal.id));

  logger.info(
    { proposalId: proposal.id, commit: commit.sha, branch: proposalBranch, pr: prUrl },
    "Proposal filed as a commit",
  );

  const basisHint = withoutBasis
    ? "\n\nHinweis: Dieser Vorschlag stammt von vor der Einführung des Basiscommits — " +
      "er wurde gegen den aktuellen Stand gebaut. Bitte den Commit kurz ansehen."
    : "";

  const filesValue = proposal.files.map((f) => f.path).join(", ");
  return (
    `Übernommen als **ein** Commit auf \`${proposalBranch}\` (${proposal.files.length} Datei(en): ${filesValue}).` +
    (prUrl ? `\n\nPull Request: ${prUrl}` : "") +
    basisHint +
    prHint
  );
}

export type Decision = "accept" | "reject" | "revision";

export async function decideProposal(
  id: number,
  decision: Decision,
  comment?: string,
): Promise<CodeProposal> {
  const proposal = await getProposal(id);
  if (!proposal) throw new Error(`Vorschlag ${id} existiert nicht.`);
  if (proposal.status === "accepted") {
    throw new Error(`Vorschlag ${id} wurde bereits übernommen.`);
  }

  if (decision !== "accept") {
    const [row] = await db
      .update(codeProposals)
      .set({
        status: decision === "reject" ? "rejected" : "revision",
        comment: comment ?? null,
        decidedAt: new Date(),
      })
      .where(eq(codeProposals.id, id))
      .returning();
    return row;
  }

  /*
   * Before writing, is the proposal still relevant? If not, it will NOT be written. Instead, the
   * proposal goes back to Lukas with a greeting to rewrite it against the current state. That is the
   * difference between "Operator has agreed" and "Operators have agreed that the work of the last
   * hour be deleted".
   */
  const conflicts = await checkFreshness(proposal);
  if (conflicts.length > 0) {
    const rationale =
      `Nicht übernommen — der Vorschlag ist nicht mehr aktuell:\n` +
      conflicts.map((k) => `- ${k.pfad}: ${k.grund}`).join("\n") +
      `\n\nEr enthält den vollständigen Dateiinhalt von damals. Übernommen würde er ` +
      `alles überschreiben, was seitdem an diesen Dateien passiert ist. ` +
      `Lukas soll die betroffenen Dateien neu lesen und den Vorschlag gegen den ` +
      `jetzigen Stand noch einmal schreiben.`;

    logger.warn({ proposalId: id, konflikte: conflicts }, "Proposal obsolete — not adopted");

    const [row] = await db
      .update(codeProposals)
      .set({
        status: "revision",
        comment: [comment, rationale].filter(Boolean).join("\n\n"),
        appliedResult: rationale,
        decidedAt: new Date(),
      })
      .where(eq(codeProposals.id, id))
      .returning();
    return row;
  }

  // First write, then mark as accepted. On the other hand, the proposal is "taken over", although
  // GitHub has rejected the commit.
  let appliedResult: string;
  try {
    appliedResult = await applyProposal(proposal);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, proposalId: id }, "Proposal could not be accepted");
    const [row] = await db
      .update(codeProposals)
      .set({ appliedResult: `Fehlgeschlagen: ${message}` })
      .where(eq(codeProposals.id, id))
      .returning();
    return row;
  }

  const [row] = await db
    .update(codeProposals)
    .set({
      status: "accepted",
      comment: comment ?? null,
      appliedResult,
      decidedAt: new Date(),
    })
    .where(eq(codeProposals.id, id))
    .returning();
  return row;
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

  const lines = rows.map((r) => {
    if (r.status === "revision") {
      return (
        `- #${r.id} "${r.title}" — {{BETREIBER}} hat zurückgeschickt und kommentiert: ` +
        `"${(r.comment ?? "").slice(0, 400)}" ` +
        `Arbeite den Kommentar ein und schick den Vorschlag neu.`
      );
    }
    return `- #${r.id} "${r.title}" — liegt im Dashboard und wartet auf {{BETREIBERS}} Entscheidung. Schlag das nicht nochmal vor.`;
  });

  return ["## DEINE OFFENEN CODE-VORSCHLÄGE", ...lines].join("\n");
}

// Preserve the existing module API for consumers.
export type { Conflict as Konflikt };
