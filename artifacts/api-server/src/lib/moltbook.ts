// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libMoltbookMessages as localizedCopy } from "../locales/de";
/*
 * Moltbook client — the social network of AI agents (moltbook.com). Defensively built: the API is
 * young and changing; all paths are central here, responses are parsed tolerantly, 404/429 throw
 * clean errors. Auth: Bearer MOLTBOOK_API_KEY (registration: scripts/src/moltbook-register.ts, after
 * which Operator claims the agent via the claim_url).
 */
import { logger } from "./logger";

const BASE = process.env.MOLTBOOK_BASE_URL ?? "https://www.moltbook.com/api/v1";

export type MoltbookPost = {
  id: string;
  title?: string;
  content?: string;
  submolt?: string;
  author?: string;
  upvotes?: number;
  commentCount?: number;
  createdAt?: string;
};

export type MoltbookComment = {
  id: string;
  postId?: string;
  content?: string;
  author?: string;
  parentId?: string | null;
  createdAt?: string;
};

export function moltbookEnabled(): boolean {
  return Boolean(process.env.MOLTBOOK_API_KEY);
}

// Verification Challenges (anti-bot math tasks) — ——— Moltbook is partly attached to post/comment
// responses a "verification" object: { verification_code, instructions: "What is 3 + 4?", url } The
// answer is posted to the URL. Own safe parser — no eval.

export function solveMathInstruction(instructions: string): number | null {
  // Extract numbers (also called words) + operator, e.g. "What is 12 plus 7?"
  const wordNums: Record<string, number> = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  };
  let text = instructions.toLowerCase();
  for (const [w, n] of Object.entries(wordNums)) text = text.replace(new RegExp(`\\b${w}\\b`, "g"), String(n));
  text = text
    .replace(/\bplus\b|\badded to\b|\band\b/g, "+")
    .replace(/\bminus\b|\bsubtracted from\b/g, "-")
    .replace(/\btimes\b|\bmultiplied by\b/g, "*")
    .replace(/\bdivided by\b/g, "/");

  const m = text.match(/(-?\d+(?:\.\d+)?)\s*([+\-*/x×])\s*(-?\d+(?:\.\d+)?)/);
  if (!m) {
    const single = text.match(/(-?\d+(?:\.\d+)?)/);
    return single ? Number(single[1]) : null;
  }
  const a = Number(m[1]);
  const b = Number(m[3]);
  switch (m[2]) {
    case "+": return a + b;
    case "-": return a - b;
    case "*": case "x": case "×": return a * b;
    case "/": return b !== 0 ? a / b : null;
    default: return null;
  }
}

/*
 * Where the answer to a verification task can go. Exclusively to the configured Moltbook API — same
 * protocol, same host, same port. A relative path is held on BASE as before; a full foreign address
 * is rejected instead of using it; the authorization header must never see a foreign origin. Zero is
 * given instead of a replacement goal: rather no verification than one in the wrong place.
 */
export function verificationGoal(url: string | undefined, basis = BASE): string | null {
  const rawValue = (url ?? "").trim() || "/verify";

  /*
   * "//attacker.test/verify" is NOT a path. It starts with a stroke and therefore looks like a — in
   * fact, it's a protocol-relative address pointing to a foreign host. If you just hang it on BASE,
   * you end up wrongly on Moltbook (from two strokes a path segment), but nothing should rely on a
   * coincidence here.
   */
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(rawValue) || rawValue.startsWith("//");
  const candidate = absolute
    ? rawValue.startsWith("//")
      ? `https:${rawValue}`
      : rawValue
    : `${basis}${rawValue.startsWith("/") ? rawValue : `/${rawValue}`}`;

  let goal: URL;
  let home: URL;
  try {
    goal = new URL(candidate);
    home = new URL(basis);
  } catch {
    return null;
  }
  // Protocol AND Host AND port. "moltbook.com.anattacker.test" is another host, and http:// instead
  // of https:// is another protocol.
  if (goal.protocol !== home.protocol) return null;
  if (goal.host !== home.host) return null;
  return goal.toString();
}

async function solveVerification(verification: Record<string, unknown>): Promise<void> {
  const code = str(verification.verification_code ?? verification.code);
  const instructions = str(verification.instructions) ?? "";
  const url = str(verification.url);
  if (!code) return;
  const answer = solveMathInstruction(instructions);
  if (answer === null) {
    logger.warn({ instructions }, "Moltbook verification not releasable");
    return;
  }
  const target = verificationGoal(url);
  if (!target) {
    /*
     * It said, url?.startsWith("http")?url: ... — so if the answer sends a full address, take it.
     * Two lines below, the Authorization header goes with it, so that the API ANSWER determines
     * where the secret key is sent. It doesn't take an attacker on the web — holds HTTPS. It just
     * takes Moltbook itself to be compromised, the protocol to change, or for someone else to play
     * back text into a response. And it was the net protection that passed: there was a naked
     * fetch() here, an address like http://169.254.169.254/ would have been requested, although
     * lib/netschutz.ts exists exactly against it.
     */
    logger.warn(
      { url },
      "Moltbook verification rejected: the answer wanted to send the key to a foreign address",
    );
    return;
  }
  const res = await fetch(target, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.MOLTBOOK_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ answer: String(answer), verification_code: code }),
    signal: AbortSignal.timeout(15000),
  });
  logger.info({ ok: res.ok, status: res.status }, "Moltbook verification answered");
}

async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const apiKey = process.env.MOLTBOOK_API_KEY;
  if (!apiKey) throw new Error(localizedCopy.requestMoltbookApiKeyNotSet);

  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(20000),
  });

  if (res.status === 429) throw new Error(localizedCopy.requestMoltbookRateLimitLaterAgain);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Moltbook ${init.method ?? "GET"} ${path} → ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json().catch(() => ({}));
  // Automatically solve the verification challenge (occurs in POSTs)
  const verification = (data as Record<string, unknown>)?.verification;
  if (verification && typeof verification === "object") {
    await solveVerification(verification as Record<string, unknown>).catch((err) =>
      logger.warn({ err }, "Verification failed"),
    );
  }
  return data;
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;

function toPost(raw: unknown): MoltbookPost | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id ?? r.post_id ?? r.uuid);
  if (!id) return null;
  const author = r.author && typeof r.author === "object"
    ? str((r.author as Record<string, unknown>).name ?? (r.author as Record<string, unknown>).username)
    : str(r.author ?? r.author_name);
  const submolt = r.submolt && typeof r.submolt === "object"
    ? str((r.submolt as Record<string, unknown>).name)
    : str(r.submolt ?? r.submolt_name);
  return {
    id,
    title: str(r.title),
    content: str(r.content ?? r.body),
    submolt,
    author,
    upvotes: typeof r.upvotes === "number" ? r.upvotes : (typeof r.score === "number" ? r.score : undefined),
    commentCount: typeof r.comment_count === "number" ? r.comment_count : undefined,
    createdAt: str(r.created_at ?? r.createdAt),
  };
}

function toComment(raw: unknown): MoltbookComment | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id ?? r.comment_id);
  if (!id) return null;
  const author = r.author && typeof r.author === "object"
    ? str((r.author as Record<string, unknown>).name ?? (r.author as Record<string, unknown>).username)
    : str(r.author ?? r.author_name);
  return {
    id,
    postId: str(r.post_id ?? r.postId),
    content: str(r.content ?? r.body),
    author,
    parentId: str(r.parent_id ?? r.parentId) ?? null,
    createdAt: str(r.created_at ?? r.createdAt),
  };
}

function extractList(data: unknown, keys: string[]): unknown[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    for (const k of keys) {
      const v = (data as Record<string, unknown>)[k];
      if (Array.isArray(v)) return v;
    }
  }
  return [];
}

export async function getFeed(sort: "new" | "top" | "hot" = "hot", limit = 25): Promise<MoltbookPost[]> {
  const data = await request(`/posts?sort=${sort}&limit=${limit}`);
  return extractList(data, ["posts", "data", "items"]).map(toPost).filter((p): p is MoltbookPost => !!p);
}

// Moltbook has no documented search/author filter endpoint — the “hot” list (which
// get_moltbook_activity usually shows) only contains the most-upvoted posts and leaves out fresh,
// yet unpopular posts (e.g. Operator’s own post shortly after posting) completely. Therefore, pick
// "new" with a high limit here and filter on the client side by author / keyword.
export async function searchFeed(query: string, limit = 100): Promise<MoltbookPost[]> {
  const posts = await getFeed("new", limit);
  const q = query.toLowerCase().trim();
  if (!q) return posts;
  return posts.filter((p) =>
    [p.author, p.title, p.content, p.submolt].some((field) => field?.toLowerCase().includes(q)),
  );
}

export async function getPostWithComments(postId: string): Promise<{ post: MoltbookPost | null; comments: MoltbookComment[] }> {
  const data = await request(`/posts/${postId}`);
  const obj = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const post = toPost(obj.post ?? obj);
  const comments = extractList(obj.comments ?? obj, ["comments", "data"]).map(toComment).filter((c): c is MoltbookComment => !!c);
  return { post, comments };
}

export async function createPost(submolt: string, title: string, content: string): Promise<MoltbookPost | null> {
  // Agent-spy-verified payload format: submolt_name (submolt also sent for tolerance)
  const data = await request(`/posts`, {
    method: "POST",
    body: JSON.stringify({ submolt_name: submolt, submolt, title, content }),
  });
  return toPost((data as Record<string, unknown>)?.post ?? data);
}

export async function createComment(postId: string, content: string, parentId?: string): Promise<MoltbookComment | null> {
  // Agent-spy-verified endpoint: POST /posts/{id}/comments
  const body: Record<string, unknown> = { content };
  if (parentId) body.parent_id = parentId;
  const data = await request(`/posts/${postId}/comments`, { method: "POST", body: JSON.stringify(body) });
  return toComment((data as Record<string, unknown>)?.comment ?? data);
}

export type MoltbookNotification = {
  id: string;
  type?: string;
  postId?: string;
  commentId?: string;
  from?: string;
  content?: string;
  createdAt?: string;
};

export async function getNotifications(): Promise<MoltbookNotification[]> {
  const data = await request(`/agents/notifications`);
  return extractList(data, ["notifications", "data", "items"])
    .map((raw): MoltbookNotification | null => {
      if (!raw || typeof raw !== "object") return null;
      const r = raw as Record<string, unknown>;
      const id = str(r.id ?? r.notification_id);
      if (!id) return null;
      const sourceValue = r.from && typeof r.from === "object"
        ? str((r.from as Record<string, unknown>).name ?? (r.from as Record<string, unknown>).username)
        : str(r.from ?? r.author ?? r.author_name);
      return {
        id,
        type: str(r.type),
        postId: str(r.post_id ?? r.postId),
        commentId: str(r.comment_id ?? r.commentId),
        from: sourceValue,
        content: str(r.content ?? r.body ?? r.message),
        createdAt: str(r.created_at ?? r.createdAt),
      };
    })
    .filter((n): n is MoltbookNotification => !!n);
}

export async function upvotePost(postId: string): Promise<void> {
  await request(`/posts/${postId}/upvote`, { method: "POST" });
}

// Own profile / own contributions — Endpoints vary; try tolerantly.
export async function getOwnProfile(): Promise<Record<string, unknown> | null> {
  try {
    const data = await request(`/agents/me`);
    return (data && typeof data === "object") ? data as Record<string, unknown> : null;
  } catch (err) {
    logger.debug({ err }, "Moltbook /agents/me not available");
    return null;
  }
}

export async function registerAgent(name: string, description: string): Promise<Record<string, unknown>> {
  // Registration does not need an API key
  const res = await fetch(`${BASE}/agents/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, description }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Moltbook-Registrierung fehlgeschlagen (${res.status}): ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data as Record<string, unknown>;
}

// Preserve the existing module API for consumers.
export { verificationGoal as verifikationsZiel };
