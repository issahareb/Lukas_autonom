// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Narrow GitHub access. It's deliberately peculiar so that both Lukas' tools and suggestion
 * management can use it without importing each other.
 */

export async function githubRequest(
  path: string,
  init?: { method: "POST" | "PUT" | "PATCH"; body: unknown },
): Promise<unknown> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error(
      "GITHUB_TOKEN ist nicht gesetzt — {{BETREIBER}} muss einen GitHub Personal Access Token in den Railway-Variablen hinterlegen. Zum Lesen reicht 'Contents: Read-only'; damit Änderungen übernommen werden können, braucht es 'Contents: Read and write'.",
    );
  }
  const res = await fetch(`https://api.github.com${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "LukasAgent/1.0",
      ...(init ? { "Content-Type": "application/json" } : {}),
    },
    body: init ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const method = init?.method ?? "GET";
    const apiPath = path.split("?", 1)[0];

    let rateLimitDetails = "";

    if (res.status === 403) {
      const remaining =
        res.headers.get("x-ratelimit-remaining") ?? "unknown";
      const resetHeader = res.headers.get("x-ratelimit-reset");

      let reset = "unknown";

      if (resetHeader !== null && resetHeader.trim() !== "") {
        const resetSeconds = Number(resetHeader);

        if (Number.isFinite(resetSeconds)) {
          const resetDate = new Date(resetSeconds * 1000);

          if (!Number.isNaN(resetDate.getTime())) {
            reset = resetDate.toISOString();
          }
        }
      }

      rateLimitDetails =
        `; x-ratelimit-remaining=${remaining}` +
        `; x-ratelimit-reset=${reset}`;
    }

    throw Object.assign(new Error(
      `GitHub API ${method} ${apiPath} ${res.status}${rateLimitDetails}: ${body.slice(0, 300)}`,
    ), {status: res.status, retryAfter: res.status === 429 ? res.headers.get("retry-after") : undefined});
  }
  return res.status === 204 ? null : res.json();
}

let cachedGithubLogin: string | null = null;

export async function resolveGithubOwner(
  repoInput: string,
): Promise<{ owner: string; repo: string }> {
  if (repoInput.includes("/")) {
    const [owner, repo] = repoInput.split("/");
    return { owner, repo };
  }
  if (!cachedGithubLogin) {
    const me = (await githubRequest("/user")) as { login: string };
    cachedGithubLogin = me.login;
  }
  return { owner: cachedGithubLogin, repo: repoInput };
}

const OWN_REPO = (process.env.LUKAS_OWN_REPO?.trim() || "Lukas_autonom").toLowerCase();

/*
 * Branch running Lukas' own code — the branch that made THIS server. Railway sets RAILWAY_GIT_BRANCH
 * itself; without Railway (local) it resets to zero. The same logic as in lib/proposals.ts for
 * "where an accepted proposal is written" - both answer the same question: which branch is the
 * living Lukas.
 */
export function selfBranch(): string | null {
  const explicit = process.env.LUKAS_SELF_PATCH_BRANCH?.trim();
  if (explicit) return explicit;
  const railway = process.env.RAILWAY_GIT_BRANCH?.trim();
  return railway || null;
}

/*
 * Deliver the branch on which to read when ‘repo’ is Lukas’s own repo — otherwise zero (foreign
 * repos normally read their default branch, that is the expected behavior there). The background to
 * why this is even necessary: GitHub’s Contents API and Code Search API ALWAYS read the default
 * branch without “ref”. The default branch of Lukas_autonom is an old Replit output without README
 * and docs/ — all actual code lives on a feature branch. Without this function, github_read_path
 * does not read "Lukas' own code", but a fossil that has nothing to do with the running system.
 * That's exactly what happened on 10 August: a search for "transcribe" found nothing, even though
 * the transcription has been built in for weeks - it was just on the wrong branch.
 */
export function ownRepoRef(repo: string): string | null {
  return repo.toLowerCase() === OWN_REPO ? selfBranch() : null;
}
