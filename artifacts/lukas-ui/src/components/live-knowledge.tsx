// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { de, enUS } from "date-fns/locale";
import { Github, Globe2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/page";
import { api } from "@/lib/lukas-api";
import { useLanguage, useT } from "@/lib/i18n";
import "./live-knowledge.css";

/* What the website chat reads by itself: the operator's own pages and public GitHub profile. */
export type LiveSource = {
  url: string;
  kind: "site" | "github";
  text: string;
  checkedAt: number | null;
  loadedAt: number | null;
  changedAt: number | null;
  error: string | null;
};

export function LiveKnowledge() {
  const t = useT();
  const { locale } = useLanguage();
  const [sources, setSources] = useState<LiveSource[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    api<{ quellen?: LiveSource[] }>("/lukas/firmenwissen/quellen")
      .then((d) => { if (current) setSources(d.quellen ?? []); })
      .catch(() => {});
    return () => { current = false; };
  }, []);

  const check = useCallback(async () => {
    setChecking(true);
    setFailed(false);
    try {
      const d = await api<{ quellen?: LiveSource[] }>("/lukas/firmenwissen/quellen/pruefen", { method: "POST" });
      setSources(d.quellen ?? []);
    } catch { setFailed(true); }
    finally { setChecking(false); }
  }, []);

  if (!sources?.length) return null;
  const since = (time: number) => formatDistanceToNow(time, { addSuffix: true, locale: locale === "de-DE" ? de : enUS });
  return (
    <Card className="live-knowledge">
      <div className="live-knowledge-head">
        <div>
          <p className="font-semibold">{t("Stays current by itself")}</p>
          <p className="text-sm text-muted-foreground">{t("The website chat reads these pages every 15 minutes. It knows its own abilities from the running code.")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={check} disabled={checking}>
          {checking ? <Loader2 className="animate-spin" size={15} /> : <RefreshCw size={15} />} {t("Check now")}
        </Button>
      </div>
      <ul>
        {sources.map((source) => {
          const github = source.kind === "github";
          const name = source.url.replace(/^https:\/\//, "").replace(/\/llms\.txt$/, "");
          const page = source.url.replace(/\/llms\.txt$/, "");
          const Icon = github ? Github : Globe2;
          return (
            <li key={source.url}>
              <Icon size={17} aria-hidden="true" />
              <a href={page} target="_blank" rel="noreferrer">{name}</a>
              <span className={source.text ? undefined : "live-knowledge-missing"}>
                {source.text && source.loadedAt
                  ? t(source.error ? "Loaded {v1}, currently not reachable" : "Checked {v1}", { v1: since(source.loadedAt) })
                  : source.error === "no llms.txt" || /^HTTP 4(?:04|10)$/.test(source.error ?? "")
                    ? t("No llms.txt found")
                    : source.checkedAt ? t("Not reachable") : t("Not checked yet")}
              </span>
            </li>
          );
        })}
      </ul>
      {failed && <p role="alert" className="text-sm text-destructive">{t("The check failed. Please try again.")}</p>}
    </Card>
  );
}
