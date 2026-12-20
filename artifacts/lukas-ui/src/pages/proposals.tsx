// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useSprache as useLanguage, useT } from "@/lib/i18n";
import { useEffect, useState, useCallback } from "react";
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
import { Seite as Page, Karte as Card, Chip, Leer, Laedt as Loading, Fehler as ErrorValue, staffel as stagger } from "@/components/page";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type ProposalFile = { path: string; content: string };

type Proposal = {
  id: number;
  repo: string;
  title: string;
  summary: string;
  reasoning: string;
  files: ProposalFile[];
  status: "pending" | "accepted" | "rejected" | "revision";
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

const STATUS_WORT: Record<Proposal["status"], string> = {
  pending: "offen",
  accepted: "übernommen",
  rejected: "abgelehnt",
  revision: "zurückgeschickt",
};

const STATUS_TON = {
  pending: "warnung",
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
  onDone: () => void;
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
      const res = await fetch(`${BASE}/api/lukas/proposals/${proposal.id}/${action}`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify(comment.trim() ? { comment: comment.trim() } : {}),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      onDone();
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
          <span className="text-[1.05rem] font-semibold tracking-tight">{proposal.title}</span>
          <span className="text-[11px] text-muted-foreground">#{proposal.id}</span>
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
          <h3 className="text-xs text-muted-foreground mb-1">{t("What will change")}</h3>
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
          {showFiles ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          {proposal.files.length} {proposal.files.length === 1 ? t("File") : t("Files")}
          {!showFiles && t(" — view")}
        </button>

        {showFiles && (
          <div className="mt-2 space-y-1.5">
            {proposal.files.map((f) => (
              <div key={f.path} className="overflow-hidden rounded-2xl bg-muted/60">
                <button
                  onClick={() => setOpenFile(openFile === f.path ? null : f.path)}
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
          placeholder={t("Comment (required to send back, otherwise optional)…")}
          rows={2}
          className="w-full resize-y rounded-2xl bg-muted/60 px-4 py-3 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:bg-muted/60"
          data-testid={`proposal-comment-${proposal.id}`}
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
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
          {proposal.targetBranch ? (
            <>
              {t("Accepting sends the change directly to")}{" "}
              <span className="font-mono">{proposal.targetBranch}</span> {t("— the branch Railway builds. It will go live a few minutes later. Nothing happens until you accept.")}
            </>
          ) : (
            <>
              {t("Accepting writes the change to the default branch. No deployment branch is configured, so the change will stay undeployed.")}
            </>
          )}
        </p>
      </div>
    </div>
  );
}

export default function Proposals() {
  const t = useT();
  const [rows, setRows] = useState<Proposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${BASE}/api/lukas/proposals`, { headers: authHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      // Applied tested instead of blind: an unexpected answer would be thrown in the .filter() and
      // make the whole page black.
      if (!Array.isArray(data)) throw new Error(t("Unexpected response from the server"));
      setRows(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? apiMessage(err.message, t) : t("Error"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // Lukas can suggest something at any time, even while looking at it here.
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  const open = rows.filter((r) => r.status === "pending");
  const rest = rows.filter((r) => r.status !== "pending");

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
      {loading && rows.length === 0 && <Loading was={t("Loading proposals…")} />}
      {error && <ErrorValue text={t("Could not load proposals ({v1})", { v1: error })} />}

      {!loading && !error && open.length === 0 && (
        <Leer
          icon={Lightbulb}
          titel={t("Nothing pending")}
          hinweis={t("No proposals right now. Suggestions from Lukas about its own code will appear here.")}
        />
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
              <OpenProposal proposal={p} onDone={load} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {rest.length > 0 && (
        <div className="mt-9">
          <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground">{t("History")}</h2>
          <div className="mt-2.5 space-y-2.5">
            {rest.map((r, idx) => (
              <Card key={r.id} verzoegerung={stagger(idx)} className="!p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm">{r.title}</span>
                  <Chip ton={STATUS_TON[r.status] ?? "neutral"}>{t(STATUS_WORT[r.status])}</Chip>
                </div>
                {r.comment && (
                  <p className="mt-1.5 text-xs break-words text-muted-foreground">
                    {t("Your comment")} {r.comment}
                  </p>
                )}
                {r.appliedResult && (
                  <p className="mt-1.5 text-xs break-words text-muted-foreground">
                    {r.appliedResult}
                  </p>
                )}
                {/*
                  Der Link zum Pull Request. Ohne ihn waere ein uebernommener
                  Vorschlag nur ein Haken — hier kann man nachsehen, was
                  tatsaechlich hinausgegangen ist, Zeile fuer Zeile.
                */}
                {r.pullRequestUrl && (
                  <a
                    href={r.pullRequestUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-muted/60 px-3 py-1.5 text-xs transition-colors hover:bg-muted/60"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    {t("View pull request")}
                  </a>
                )}
              </Card>
            ))}
          </div>
        </div>
      )}
    </Page>
  );
}
