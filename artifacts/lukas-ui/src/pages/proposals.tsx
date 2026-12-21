// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useSprache as useLanguage, useT } from "@/lib/i18n";
import { useEffect, useState, useCallback, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Lightbulb,
  RefreshCw,
  Check,
  X,
  Undo2,
  ChevronDown,
  ChevronRight,
  GitPullRequest,
} from "lucide-react";
import {
  Seite as Page,
  Karte as Card,
  Chip,
  Leer,
  Laedt as Loading,
  Fehler as ErrorValue,
  staffel as stagger,
} from "@/components/page";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type ProposalFile = { path: string; content: string };

type Proposal = {
  id: number;
  repo: string;
  title: string;
  summary: string;
  reasoning: string;
  files: ProposalFile[];
  status:
    "pending" | "accepted" | "rejected" | "revision" | "applying" | "uncertain";
  submission?: {
    repository: string;
    branch: string;
    commit: string;
    target: string | null;
  } | null;
  comment: string | null;
  appliedResult: string | null;
  targetBranch: string | null;
  /*
   * Branch and Pull Request are only created when accepted, and they are here because an accepted
   * proposal would otherwise only be a catch: with the link you can see what actually went out.
   */
  branchName: string | null;
  pullRequestUrl: string | null;
  createdAt: string;
  decidedAt: string | null;
};

const statusLabels: Record<Proposal["status"], string> = {
  pending: "pending",
  applying: "applying change",
  uncertain: "branch unconfirmed",
  accepted: "accepted",
  rejected: "denied",
  revision: "sent back",
};

const statusTones = {
  pending: "warnung",
  applying: "info",
  uncertain: "warnung",
  accepted: "gut",
  rejected: "schlecht",
  revision: "info",
} as const;

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** An open card: what happens, what files, three buttons. */
function OpenProposal({
  proposal,
  onDone,
}: {
  proposal: Proposal;
  onDone: (proposal: Proposal) => void;
}) {
  const { t, locale } = useLanguage();
  const [showFiles, setShowFiles] = useState(false);
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const decide = async (action: "accept" | "reject" | "revise") => {
    if (action === "revise" && !comment.trim()) {
      setError(t("Briefly describe what Lukas should change."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `${BASE}/api/lukas/proposals/${proposal.id}/${action}`,
        {
          method: "POST",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(comment.trim() ? { comment: comment.trim() } : {}),
            ...(action === "accept"
              ? { targetBranch: proposal.targetBranch }
              : {}),
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const saved = await res.json();
      if (saved?.id !== proposal.id || !saved.status)
        throw new Error(t("Unexpected response from the server"));
      onDone(saved);
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="card-soft rise space-y-4 rounded-3xl p-5 ring-1 ring-[color:var(--warn-line)]"
      data-testid={`proposal-${proposal.id}`}
    >
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Lightbulb className="h-4 w-4 shrink-0 text-[color:var(--warn)]" />
          <span className="text-[1.05rem] font-semibold tracking-tight">
            {proposal.title}
          </span>
          <span className="text-[11px] text-muted-foreground">
            #{proposal.id}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {proposal.repo} ·{" "}
          {new Date(proposal.createdAt).toLocaleString(locale, {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </p>
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-xs text-muted-foreground mb-1">
            {t("What will change")}
          </h3>
          <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
            {proposal.summary}
          </p>
        </div>
        {proposal.reasoning && (
          <div>
            <h3 className="text-xs text-muted-foreground mb-1">{t("Why")}</h3>
            <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap break-words">
              {proposal.reasoning}
            </p>
          </div>
        )}
      </div>

      <div>
        <button
          onClick={() => setShowFiles((v) => !v)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          {showFiles ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
          {proposal.files.length}{" "}
          {proposal.files.length === 1 ? t("File") : t("Files")}
          {!showFiles && t(" — view")}
        </button>

        {showFiles && (
          <div className="mt-2 space-y-1.5">
            {proposal.files.map((f) => (
              <div
                key={f.path}
                className="overflow-hidden rounded-2xl bg-muted/60"
              >
                <button
                  onClick={() =>
                    setOpenFile(openFile === f.path ? null : f.path)
                  }
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-muted/60"
                >
                  {/* Mono: das ist ein Dateipfad. */}
                  <span className="truncate font-mono">{f.path}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {f.content.split("\n").length} {t("lines")}
                  </span>
                </button>
                {openFile === f.path && (
                  <pre className="max-h-80 overflow-auto bg-muted p-3.5 text-[11px] leading-relaxed">
                    {f.content}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={t(
            "Comment (required to send back, otherwise optional)…",
          )}
          rows={2}
          className="w-full resize-y rounded-2xl bg-muted/60 px-4 py-3 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:bg-muted/60"
          data-testid={`proposal-comment-${proposal.id}`}
        />
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => decide("accept")}
            className="flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-transform hover:scale-[1.03] disabled:opacity-40 disabled:hover:scale-100"
          >
            <Check className="h-4 w-4" /> {t("Accept")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => decide("revise")}
            className="flex items-center gap-1.5 rounded-full bg-muted/60 px-4 py-2 text-sm transition-colors hover:bg-[var(--hd-hover)] disabled:opacity-40"
          >
            <Undo2 className="h-4 w-4" /> {t("Send back with comment")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => decide("reject")}
            className="flex items-center gap-1.5 rounded-full bg-destructive/12 px-4 py-2 text-sm text-[color:var(--bad)] transition-colors hover:bg-destructive/20 disabled:opacity-40"
          >
            <X className="h-4 w-4" /> {t("Deny")}
          </button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {t(
            "When you accept, Lukas creates a separate branch and attempts to open a pull request. Merging and deployment are separate steps.",
          )}
          <span className="mt-1 block">
            {t("Pull request target")} ·{" "}
            <span className="font-mono break-all">
              {proposal.targetBranch || t("Repository default branch")}
            </span>
          </span>
        </p>
      </div>
    </div>
  );
}

function verifiedLink(row: Proposal) {
  if (row.status !== "accepted" || !row.pullRequestUrl) return null;
  const match = row.pullRequestUrl.match(
    /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/pull\/[1-9]\d*$/i,
  );
  if (!match || [".", ".."].includes(match[2])) return null;
  const full = (match[1] + "/" + match[2]).toLowerCase();
  if (row.submission && row.submission.repository.toLowerCase() !== full)
    return null;
  return [full, match[2].toLowerCase()].includes(row.repo.toLowerCase())
    ? row.pullRequestUrl
    : null;
}

function BranchStatus({
  row,
  onDone,
}: {
  row: Proposal;
  onDone: (value: Proposal) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `${BASE}/api/lukas/proposals/${row.id}/check`,
        {
          method: "POST",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          body: "{}",
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data?.error ?? "Cannot verify proposal.");
      if (data?.id !== row.id || !data.status)
        throw new Error(t("Unexpected response from the server"));
      onDone(data);
    } catch (e) {
      setError(
        e instanceof Error
          ? apiMessage(e.message, t)
          : t("Cannot verify proposal."),
      );
    } finally {
      setBusy(false);
    }
  };
  const link = verifiedLink(row);
  return (
    <div className="mt-2 space-y-2 break-words text-xs text-muted-foreground">
      {row.status === "accepted" && row.branchName && (
        <p>
          {t("Confirmed branch")} ·{" "}
          <code className="break-all">{row.branchName}</code>
        </p>
      )}
      {row.status === "applying" && (
        <p>
          {t(
            "Creating the branch. If interrupted, check its status after ten minutes.",
          )}
        </p>
      )}
      {row.status === "uncertain" && !row.submission && (
        <p>
          {t(
            "This earlier change has no recorded commit. Check the original repository before deciding what to do.",
          )}
        </p>
      )}
      {row.status === "uncertain" && row.submission && (
        <p>
          {t(
            "The branch is unconfirmed. Checking reads the GitHub state without repeating any writes.",
          )}
        </p>
      )}
      {row.status === "accepted" && !link && (
        <p>{t("Pull request unconfirmed. Check the branch or open GitHub.")}</p>
      )}
      {row.submission && !link && (
        <div className="font-mono">
          <p className="break-all">{row.submission.repository}</p>
          <p className="flex flex-wrap gap-x-2 gap-y-1">
            <span className="break-all">{row.submission.branch}</span>{" "}
            <code className="whitespace-nowrap">
              {row.submission.commit.slice(0, 12)}
            </code>
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {link ? (
        <>
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-muted/60 px-3 py-1.5 hover:bg-muted/80"
          >
            <GitPullRequest className="h-3.5 w-3.5" />
            {t("View pull request")}
          </a>
          <p>
            {t("Opening a pull request and merging it are separate steps.")}
          </p>
        </>
      ) : (
        (row.status === "applying" ||
          (row.status === "uncertain" && row.submission) ||
          (row.status === "accepted" &&
            row.submission &&
            !row.pullRequestUrl)) && (
          <button
            type="button"
            onClick={check}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-muted px-4 py-2 text-sm text-foreground disabled:opacity-50"
          >
            <RefreshCw className={busy ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            {t("Check branch")}
          </button>
        )
      )}
    </div>
  );
}

export default function Proposals() {
  const t = useT();
  const [rows, setRows] = useState<Proposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const version = useRef(0);
  function update(record: Proposal) {
    ++version.current;
    setRows((rows) => rows.map((row) => (row.id === record.id ? record : row)));
    setError(null);
  }
  const load = useCallback(async () => {
    const request = ++version.current;
    try {
      const res = await fetch(`${BASE}/api/lukas/proposals`, {
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      // Applied tested instead of blind: an unexpected answer would be thrown in the .filter() and
      // make the whole page black.
      if (!Array.isArray(data))
        throw new Error(t("Unexpected response from the server"));
      if (request !== version.current) return;
      setRows(data);
      setError(null);
    } catch (err) {
      if (request === version.current)
        setError(
          err instanceof Error ? apiMessage(err.message, t) : t("Error"),
        );
    } finally {
      if (request === version.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // Lukas can suggest something at any time, even while looking at it here.
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  const open = rows.filter((r) => r.status === "pending");
  const review = rows.filter(
    (r) => r.status === "applying" || r.status === "uncertain",
  );
  const rest = rows.filter((r) => !open.includes(r) && !review.includes(r));

  return (
    <Page
      icon={Lightbulb}
      titel={t("Suggestions")}
      unterzeile={t("Changes Lukas proposes to its own code.")}
      aktionen={
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-2 rounded-full bg-muted/60 px-4 py-2 text-sm transition-colors hover:bg-muted/60"
        >
          <RefreshCw className="h-4 w-4" /> {t("Refresh")}
        </button>
      }
    >
      {loading && rows.length === 0 && (
        <Loading was={t("Loading proposals…")} />
      )}
      {error && (
        <ErrorValue
          text={t("Could not load proposals ({v1})", { v1: error })}
        />
      )}

      {!loading && !error && open.length === 0 && review.length === 0 && (
        <Leer
          icon={Lightbulb}
          titel={t("Nothing pending")}
          hinweis={t(
            "No proposals right now. Suggestions from Lukas about its own code will appear here.",
          )}
        />
      )}

      {review.length > 0 && (
        <section className="space-y-3">
          <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground">
            {t("Needs review")}
          </h2>
          {review.map((row) => (
            <Card key={row.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-words text-sm">
                  #{row.id} · {row.title}
                </span>
                <Chip ton={statusTones[row.status]}>
                  {t(statusLabels[row.status])}
                </Chip>
              </div>
              <BranchStatus row={row} onDone={update} />
            </Card>
          ))}
        </section>
      )}
      <div className="space-y-5">
        <AnimatePresence initial={false}>
          {open.map((p) => (
            <motion.div
              key={p.id}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
              transition={{ type: "spring", stiffness: 420, damping: 36 }}
            >
              <OpenProposal proposal={p} onDone={update} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {rest.length > 0 && (
        <div className="mt-9">
          <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground">
            {t("History")}
          </h2>
          <div className="mt-2.5 space-y-2.5">
            {rest.map((r, idx) => (
              <Card key={r.id} verzoegerung={stagger(idx)} className="!p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm">{r.title}</span>
                  <Chip ton={statusTones[r.status] ?? "neutral"}>
                    {t(statusLabels[r.status])}
                  </Chip>
                </div>
                {r.comment && (
                  <p className="mt-1.5 text-xs break-words text-muted-foreground">
                    {t("Your comment")} {r.comment}
                  </p>
                )}
                {r.appliedResult && !r.submission && (
                  <p className="mt-1.5 text-xs break-words text-muted-foreground">
                    {r.appliedResult}
                  </p>
                )}
                {r.status === "accepted" && (
                  <BranchStatus row={r} onDone={update} />
                )}
              </Card>
            ))}
          </div>
        </div>
      )}
    </Page>
  );
}
