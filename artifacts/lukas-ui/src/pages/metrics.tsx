// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSprache as useLanguage } from "@/lib/i18n";
import ExternalWebsiteStats from "@/components/external-site-stats";
import WebsiteActivity from "@/components/website-activity";
import Usage from "@/components/usage";
import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Seite as Page, Fehler as Error } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { Activity, AlertTriangle, Info, Inbox, ShieldCheck, Wrench } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type DailyValue = {
  tag: string;
  werkzeugAufrufe: number;
  werkzeugFehler: number;
  fehlerquote: number | null;
  modellAufrufe: number;
  tokenRein: number;
  tokenRaus: number;
  tokenGesamt?: number;
  verbrauchErfasst?: boolean;
  cacheQuote: number | null;
  freigabenGefragt: number;
  freigabenErteilt: number;
  meldungenNeu: number;
  stoerungen: number;
};

type Anomaly = {
  kennzahl: string;
  heute: number;
  ueblich: number;
  schwere: "hinweis" | "warnung";
  satz: string;
};

type Metrics = {
  reihe: DailyValue[];
  auffaelligkeiten: Anomaly[];
  jetzt: { freigabenOffen: number; meldungenOffen: number };
  schlechtesteWerkzeuge: Array<{ schluessel: string; fehler: number; grund: string }>;
};

function usableMetrics(data: Metrics | null): data is Metrics {
  const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  return data !== null && count(data?.jetzt?.freigabenOffen) && count(data?.jetzt?.meldungenOffen)
    && Array.isArray(data.reihe) && data.reihe.every(day => typeof day?.tag === "string")
    && Array.isArray(data.auffaelligkeiten) && data.auffaelligkeiten.every(item =>
      typeof item?.kennzahl === "string" && typeof item.satz === "string")
    && Array.isArray(data.schlechtesteWerkzeuge) && data.schlechtesteWerkzeuge.every(item =>
      typeof item?.schluessel === "string" && typeof item.grund === "string" && count(item.fehler));
}

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/*
 * A fourteen-day metric. CONSCIOUSLY ONE PICTURE EVERY Size, not a six-line chart. A 0 to 1, tokens
 * go into the millions — putting both on one axis makes one curve a line on the ground. Two axes
 * would be the obvious and false rescue: then the choice of scales determines which curve looks
 * dramatic, and that is no longer a statement about the data. Color has no meaning here, it is just
 * ink.
 */
function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const center = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[center] : (sorted[center - 1] + sorted[center]) / 2;
}

function History({
  titel: title,
  reihe: row,
  wert: value,
  zeige: show,
  einheit: unit,
  index = 0,
}: {
  titel: string;
  reihe: DailyValue[];
  wert: (t: DailyValue) => number | null;
  zeige: (v: number | null) => string;
  einheit?: string;
  index?: number;
}) {
  const { t, locale } = useLanguage();
  // Keep the selected date stable when a refresh moves the window.
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const selectedIndex = selectedDate === null ? -1 : row.findIndex(day => day.tag === selectedDate);
  const over = selectedIndex < 0 ? null : selectedIndex;
  const values = row.map(day => {
    const observed = value(day);
    return Number.isFinite(observed) ? observed : null;
  });
  const max = Math.max(...values.map((v) => v ?? 0), 0);
  const today = values[values.length - 1] ?? null;
  const shown = over === null ? today : values[over] ?? null;
  /*
   * The comparison is a word next to the number: "about usual" says more than any curve. Usually,
   * the median of the previous days with the measured value, as above in the anomalies.
   */
  const usual = median(values.slice(0, -1).filter((v): v is number => v !== null));
  const deviation =
    over === null && today !== null && usual !== null && usual > 0
      ? Math.round(((today - usual) / usual) * 100)
      : null;

  const H = 52;
  const WIDTH = 12;
  const GAP = 3; // The gap leaves adjacent beams two beams.
  const R = 3;

  return (
    <div
      className="kennzahl-verlauf"
      style={{ ["--i" as string]: index }}
      onMouseLeave={() => setSelectedDate(null)}
    >
      <div className="kennzahl-verlauf-kopf">
        <span>{title}</span>
        {deviation !== null && deviation !== 0 && (
          <em data-richtung={deviation > 0 ? "hoch" : "runter"}>
            {deviation > 0 ? "▲" : "▼"} {Math.abs(deviation)} {t("% vs. usual")}
          </em>
        )}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="text-[28px] font-semibold leading-none tracking-tight tabular-nums">{show(shown)}</span>
        {/* Omit the percentage sign when the value is missing. */}
        {unit && shown !== null && (
          <span className="text-xs text-muted-foreground">{unit}</span>
        )}
      </div>
      <div className="mt-1 h-4 text-[11px] text-muted-foreground">
        {over === null
          ? t("today")
          : new Date(row[over].tag).toLocaleDateString(locale, {
              weekday: "short",
              day: "2-digit",
              month: "2-digit",
            })}
      </div>

      <svg
        className="kennzahl-balken mt-3 w-full"
        viewBox={`0 0 ${row.length * (WIDTH + GAP)} ${H}`}
        height={H}
        preserveAspectRatio="none"
        role="img"
        aria-label={t("{v1}, trend over {v2} days", { v1: title, v2: row.length })}
      >
        {values.map((v, i) => {
          /*
           * An empty day is different from a day with a zero value — "no calls, no quota" must not
           * look like "quota 0" — so it remains a flat line on the baseline.
           */
          const heightValue = v === null || max === 0 ? 1 : Math.max(1, (v / max) * (H - 2));
          const x = i * (WIDTH + GAP);
          const y = H - heightValue;
          const r = Math.min(R, heightValue / 2);
          // Round ends on top, sitting firmly on the baseline.
          const d =
            `M${x} ${H} L${x} ${y + r} Q${x} ${y} ${x + r} ${y} ` +
            `L${x + WIDTH - r} ${y} Q${x + WIDTH} ${y} ${x + WIDTH} ${y + r} L${x + WIDTH} ${H} Z`;
          const last = i === values.length - 1;
          return (
            <path
              key={row[i].tag}
              d={d}
              style={{ ["--b" as string]: i }}
              data-art={v === null ? "leer" : last ? "heute" : "tag"}
              data-gedimmt={over !== null && over !== i ? "" : undefined}
              onMouseEnter={() => setSelectedDate(row[i].tag)}
              onClick={() => setSelectedDate(row[i].tag)}
            />
          );
        })}
      </svg>
    </div>
  );
}

/*
 * The point on this page is at the top, and it's text, not a diagram: WHAT'S DOING TODAY OTHER. The
 * gradients below are the evidence for it. The other way around, it would be a view you have to look
 * for yourself — and that's exactly what nobody's been before. After that: consumption, then the
 * websites (from LUKAS_WEBSITES and LUKAS-WEBSItes_EXTERN) share a switch instead of standing among
 * themselves — an unreachable external statistic should not be the first line of the page. Empty is
 * therefore a good result and is labeled as such, not as missing content.
 */
export default function MetricsPage() {
  const { t, locale } = useLanguage();
  const [data, setData] = useState<Metrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [websites, setWebsites] = useState<{ domain: string; art: "eigen" | "extern" }[]>([]);
  const [website, setWebsite] = useState<string>("");
  useEffect(() => {
    fetch(`${BASE}/api/lukas/websites`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { const l: { domain: string; art: "eigen" | "extern" }[] = Array.isArray(d?.websites) ? d.websites : []; setWebsites(l); setWebsite((w) => w || (l.some((x) => x.art === "eigen") ? "eigen" : l[0]?.domain ?? "")); })
      .catch(() => setWebsites([]));
  }, []);
  const own = websites.filter((w) => w.art === "eigen").map((w) => w.domain);
  const tab = [
    ...(own.length ? [{ key: "eigen", label: own.length === 1 ? own[0] : t("Your websites") }] : []),
    ...websites.filter((w) => w.art === "extern").map((w) => ({ key: w.domain, label: w.domain })),
  ];

  const load = useCallback(() => {
    fetch(`${BASE}/api/lukas/kennzahlen`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Metrics | null) => setData(usableMetrics(d) ? d : null))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const percent = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}`);
  const number = (v: number | null) => (v === null ? "–" : v.toLocaleString(locale));
  const short = (v: number | null) =>
    v === null ? "–" : v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)} M` : v.toLocaleString(locale);

  return (
    <Page
      icon={Activity}
      titel={t("Metrics")}
      breit
      unterzeile={t("Fourteen days, compared with the median of previous days.")}
      aktionen={
        data && (data.jetzt.freigabenOffen > 0 || data.jetzt.meldungenOffen > 0) ? (
          <div className="kennzahl-offen" aria-label={t("Open now")}>
            <span><ShieldCheck className="h-3.5 w-3.5" /><strong>{data.jetzt.freigabenOffen}</strong><span>{t("Pending approvals")}</span></span>
            <span><Inbox className="h-3.5 w-3.5" /><strong>{data.jetzt.meldungenOffen}</strong><span>{t("Open notifications")}</span></span>
          </div>
        ) : undefined
      }
    >
      <div className="kennzahlen space-y-10">
      {loading && <div className="grid gap-3 sm:grid-cols-3"><Skeleton className="h-36 rounded-3xl" /><Skeleton className="h-36 rounded-3xl" /><Skeleton className="h-36 rounded-3xl" /></div>}

      {!loading && !data && (
        <Error text={t("Could not load metrics.")} />
      )}

      {data && (
        <>
          {/* Changes observed today */}
          {(data.reihe.length > 0 || data.auffaelligkeiten.length > 0) && (
            <section className="space-y-2" aria-label={t("Unusual activity")}>
              {data.auffaelligkeiten.length === 0 ? (
                <div className="kennzahl-ruhig">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>{t("No anomalies detected in the available data. Gaps in measurements cannot rule out problems.")}</span>
                </div>
              ) : (
                data.auffaelligkeiten.map((a) => (
                  <div
                    key={a.kennzahl}
                    className="kennzahl-hinweis"
                    data-schwere={a.schwere}
                  >
                    {a.schwere === "warnung" ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <Info className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <div>
                      {/* Show the severity in text as well as color. */}
                      <div className="font-medium">
                        {a.schwere === "warnung" ? t("Warning") : t("Notice")} · {a.kennzahl}
                      </div>
                      <div className="text-muted-foreground">{a.satz}</div>
                    </div>
                  </div>
                ))
              )}
            </section>
          )}

          {/* History */}
          <section aria-labelledby="kennzahl-lukas">
            <div className="workspace-subhead"><h2 id="kennzahl-lukas">{t("Lukas in operation")}</h2>{data.reihe.length > 0 && <p>{t("14 days · hover over the bars")}</p>}</div>
            {data.reihe.length === 0 ? (
              <p className="text-sm text-muted-foreground" role="status">{t("No daily measurements are available yet.")}</p>
            ) : (
              <div className="kennzahl-raster">
                <History index={0} titel={t("Failed tool calls")} reihe={data.reihe} wert={(t) => t.fehlerquote} zeige={percent} einheit="%" />
                <History index={1} titel={t("Tool calls")} reihe={data.reihe} wert={(t) => t.werkzeugAufrufe} zeige={number} />
                <History index={2} titel="Tokens" reihe={data.reihe} wert={(t) => t.verbrauchErfasst === false ? null : (t.tokenGesamt ?? t.tokenRein + t.tokenRaus)} zeige={short} />
                <History index={3} titel={t("From cache")} reihe={data.reihe} wert={(t) => t.cacheQuote} zeige={percent} einheit="%" />
                <History index={4} titel={t("Incidents")} reihe={data.reihe} wert={(t) => t.stoerungen} zeige={number} />
                <History index={5} titel={t("Approvals requested")} reihe={data.reihe} wert={(t) => t.freigabenGefragt} zeige={number} />
              </div>
            )}
          </section>

          {/* Failed tools */}
          {data.schlechtesteWerkzeuge.length > 0 && (
            <section>
              <div className="workspace-subhead"><h2 className="flex items-center gap-2"><Wrench className="h-4 w-4" /> {t("Most frequent failures today")}</h2></div>
              <div className="card-soft overflow-x-auto rounded-3xl">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] text-muted-foreground">
                      <th className="px-4 pb-1 pt-3.5 font-normal">{t("Tool")}</th>
                      <th className="px-4 pb-1 pt-3.5 font-normal tabular-nums">{t("Error")}</th>
                      <th className="px-4 pb-1 pt-3.5 font-normal">{t("Most common reason")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.schlechtesteWerkzeuge.map((w) => (
                      <tr key={w.schluessel} className="border-t border-border/60">
                        <td className="px-4 py-2 font-mono text-xs">{w.schluessel}</td>
                        <td className="px-4 py-2 tabular-nums">{w.fehler}</td>
                        <td className="px-4 py-2 text-muted-foreground">{w.grund}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      <Usage />

      {/* ── Websites ─────────────────────────────────────────────────── */}
      {websites.length > 0 && <section aria-labelledby="kennzahl-websites">
        <div className="workspace-subhead kennzahl-websites-kopf">
          <h2 id="kennzahl-websites">Websites</h2>
          {tab.length > 1 && <div className="segmente segmente--klein" role="tablist" aria-label={t("Choose website")}>
            {tab.map(({ key: domain, label }) => (
              <button
                key={domain}
                type="button"
                role="tab"
                aria-selected={website === domain}
                className="segmente-link"
                data-aktiv={website === domain ? "" : undefined}
                onClick={() => setWebsite(domain)}
              >
                {website === domain && <motion.span layoutId="website-pille" className="segmente-pille" aria-hidden="true" transition={{ type: "spring", stiffness: 520, damping: 38 }} />}
                <span>{label}</span>
              </button>
            ))}
          </div>}
        </div>
        <div key={website} className="kennzahl-website">
          {website === "eigen" ? <WebsiteActivity sites={own} /> : website ? <ExternalWebsiteStats site={website} /> : null}
        </div>
      </section>}
      </div>
    </Page>
  );
}
