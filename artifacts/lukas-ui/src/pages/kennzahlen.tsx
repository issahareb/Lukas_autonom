// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useSprache } from "@/lib/i18n";
import ExterneWebsiteStats from "@/components/externe-website-stats";
import WebsiteActivity from "@/components/website-activity";
import Verbrauch from "@/components/verbrauch";
import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Seite, Fehler } from "@/components/seite";
import { Skeleton } from "@/components/ui/skeleton";
import { Activity, AlertTriangle, Info, Inbox, ShieldCheck, Wrench } from "lucide-react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Tageswert = {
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

type Auffaelligkeit = {
  kennzahl: string;
  heute: number;
  ueblich: number;
  schwere: "hinweis" | "warnung";
  satz: string;
};

type Kennzahlen = {
  reihe: Tageswert[];
  auffaelligkeiten: Auffaelligkeit[];
  jetzt: { freigabenOffen: number; meldungenOffen: number };
  schlechtesteWerkzeuge: Array<{ schluessel: string; fehler: number; grund: string }>;
};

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
function median(werte: number[]): number | null {
  if (!werte.length) return null;
  const sortiert = [...werte].sort((x, y) => x - y);
  const mitte = Math.floor(sortiert.length / 2);
  return sortiert.length % 2 ? sortiert[mitte] : (sortiert[mitte - 1] + sortiert[mitte]) / 2;
}

function Verlauf({
  titel,
  reihe,
  wert,
  zeige,
  einheit,
  index = 0,
}: {
  titel: string;
  reihe: Tageswert[];
  wert: (t: Tageswert) => number | null;
  zeige: (v: number | null) => string;
  einheit?: string;
  index?: number;
}) {
  const { t, locale } = useSprache();
  const [ueber, setUeber] = useState<number | null>(null);
  const werte = reihe.map(wert);
  const max = Math.max(...werte.map((v) => v ?? 0), 0);
  const heute = werte[werte.length - 1];
  const gezeigt = ueber === null ? heute : werte[ueber];
  /*
   * The comparison is a word next to the number: "about usual" says more than any curve. Usually,
   * the median of the previous days with the measured value, as above in the anomalies.
   */
  const ueblich = median(werte.slice(0, -1).filter((v): v is number => v !== null));
  const abweichung =
    ueber === null && heute !== null && ueblich !== null && ueblich > 0
      ? Math.round(((heute - ueblich) / ueblich) * 100)
      : null;

  const H = 52;
  const BREITE = 12;
  const LUECKE = 3; // The gap leaves adjacent beams two beams.
  const R = 3;

  return (
    <div
      className="kennzahl-verlauf"
      style={{ ["--i" as string]: index }}
      onMouseLeave={() => setUeber(null)}
    >
      <div className="kennzahl-verlauf-kopf">
        <span>{titel}</span>
        {abweichung !== null && abweichung !== 0 && (
          <em data-richtung={abweichung > 0 ? "hoch" : "runter"}>
            {abweichung > 0 ? "▲" : "▼"} {Math.abs(abweichung)} {t("% vs. usual")}
          </em>
        )}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="text-[28px] font-semibold leading-none tracking-tight tabular-nums">{zeige(gezeigt)}</span>
        {/* Ohne Wert auch keine Einheit: "– %" behauptet eine Messung, die es
            nicht gab. */}
        {einheit && gezeigt !== null && (
          <span className="text-xs text-muted-foreground">{einheit}</span>
        )}
      </div>
      <div className="mt-1 h-4 text-[11px] text-muted-foreground">
        {ueber === null
          ? "heute"
          : new Date(reihe[ueber].tag).toLocaleDateString(locale, {
              weekday: "short",
              day: "2-digit",
              month: "2-digit",
            })}
      </div>

      <svg
        className="kennzahl-balken mt-3 w-full"
        viewBox={`0 0 ${reihe.length * (BREITE + LUECKE)} ${H}`}
        height={H}
        preserveAspectRatio="none"
        role="img"
        aria-label={t("{v1}, trend over {v2} days", { v1: titel, v2: reihe.length })}
      >
        {werte.map((v, i) => {
          /*
           * An empty day is different from a day with a zero value — "no calls, no quota" must not
           * look like "quota 0" — so it remains a flat line on the baseline.
           */
          const hoehe = v === null || max === 0 ? 1 : Math.max(1, (v / max) * (H - 2));
          const x = i * (BREITE + LUECKE);
          const y = H - hoehe;
          const r = Math.min(R, hoehe / 2);
          // Round ends on top, sitting firmly on the baseline.
          const d =
            `M${x} ${H} L${x} ${y + r} Q${x} ${y} ${x + r} ${y} ` +
            `L${x + BREITE - r} ${y} Q${x + BREITE} ${y} ${x + BREITE} ${y + r} L${x + BREITE} ${H} Z`;
          const letzter = i === werte.length - 1;
          return (
            <path
              key={reihe[i].tag}
              d={d}
              style={{ ["--b" as string]: i }}
              data-art={v === null ? "leer" : letzter ? "heute" : "tag"}
              data-gedimmt={ueber !== null && ueber !== i ? "" : undefined}
              onMouseEnter={() => setUeber(i)}
              onClick={() => setUeber(i)}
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
export default function KennzahlenSeite() {
  const { t, locale } = useSprache();
  const [daten, setDaten] = useState<Kennzahlen | null>(null);
  const [laedt, setLaedt] = useState(true);
  const [websites, setWebsites] = useState<{ domain: string; art: "eigen" | "extern" }[]>([]);
  const [website, setWebsite] = useState<string>("");
  useEffect(() => {
    fetch(`${BASE}/api/lukas/websites`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { const l: { domain: string; art: "eigen" | "extern" }[] = Array.isArray(d?.websites) ? d.websites : []; setWebsites(l); setWebsite((w) => w || (l.some((x) => x.art === "eigen") ? "eigen" : l[0]?.domain ?? "")); })
      .catch(() => setWebsites([]));
  }, []);
  const eigene = websites.filter((w) => w.art === "eigen").map((w) => w.domain);
  const reiter = [
    ...(eigene.length ? [{ key: "eigen", label: eigene.length === 1 ? eigene[0] : t("Your websites") }] : []),
    ...websites.filter((w) => w.art === "extern").map((w) => ({ key: w.domain, label: w.domain })),
  ];

  const laden = useCallback(() => {
    fetch(`${BASE}/api/lukas/kennzahlen`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Kennzahlen | null) => setDaten(d))
      .catch(() => setDaten(null))
      .finally(() => setLaedt(false));
  }, []);

  useEffect(() => {
    laden();
    const t = setInterval(laden, 60_000);
    return () => clearInterval(t);
  }, [laden]);

  const prozent = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}`);
  const zahl = (v: number | null) => (v === null ? "–" : v.toLocaleString(locale));
  const kurz = (v: number | null) =>
    v === null ? "–" : v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)} M` : v.toLocaleString(locale);

  return (
    <Seite
      icon={Activity}
      titel={t("Metrics")}
      breit
      unterzeile={t("Fourteen days, compared with the median of previous days.")}
      aktionen={
        daten && (daten.jetzt.freigabenOffen > 0 || daten.jetzt.meldungenOffen > 0) ? (
          <div className="kennzahl-offen" aria-label={t("Open now")}>
            <span><ShieldCheck className="h-3.5 w-3.5" /><strong>{daten.jetzt.freigabenOffen}</strong><span>{t("Pending approvals")}</span></span>
            <span><Inbox className="h-3.5 w-3.5" /><strong>{daten.jetzt.meldungenOffen}</strong><span>{t("Open notifications")}</span></span>
          </div>
        ) : undefined
      }
    >
      <div className="kennzahlen space-y-10">
      {laedt && <div className="grid gap-3 sm:grid-cols-3"><Skeleton className="h-36 rounded-3xl" /><Skeleton className="h-36 rounded-3xl" /><Skeleton className="h-36 rounded-3xl" /></div>}

      {!laedt && !daten && (
        <Fehler text={t("Could not load metrics.")} />
      )}

      {daten && (
        <>
          {/* ── Was heute anders läuft ────────────────────────────────── */}
          <section className="space-y-2" aria-label={t("Unusual activity")}>
            {daten.auffaelligkeiten.length === 0 ? (
              <div className="kennzahl-ruhig">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>{t("No anomalies detected in the available data. Gaps in measurements cannot rule out problems.")}</span>
              </div>
            ) : (
              daten.auffaelligkeiten.map((a) => (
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
                    {/* Nie nur die Farbe: das Wort steht daneben. */}
                    <div className="font-medium">
                      {a.schwere === "warnung" ? t("Warning") : t("Notice")} · {a.kennzahl}
                    </div>
                    <div className="text-muted-foreground">{a.satz}</div>
                  </div>
                </div>
              ))
            )}
          </section>

          {/* ── Die Verläufe ──────────────────────────────────────────── */}
          <section aria-labelledby="kennzahl-lukas">
            <div className="workspace-subhead"><h2 id="kennzahl-lukas">{t("Lukas in operation")}</h2><p>{t("14 days · hover over the bars")}</p></div>
            <div className="kennzahl-raster">
              <Verlauf index={0} titel={t("Failed tool calls")} reihe={daten.reihe} wert={(t) => t.fehlerquote} zeige={prozent} einheit="%" />
              <Verlauf index={1} titel={t("Tool calls")} reihe={daten.reihe} wert={(t) => t.werkzeugAufrufe} zeige={zahl} />
              <Verlauf index={2} titel="Tokens" reihe={daten.reihe} wert={(t) => t.verbrauchErfasst === false ? null : (t.tokenGesamt ?? t.tokenRein + t.tokenRaus)} zeige={kurz} />
              <Verlauf index={3} titel={t("From cache")} reihe={daten.reihe} wert={(t) => t.cacheQuote} zeige={prozent} einheit="%" />
              <Verlauf index={4} titel={t("Incidents")} reihe={daten.reihe} wert={(t) => t.stoerungen} zeige={zahl} />
              <Verlauf index={5} titel={t("Approvals requested")} reihe={daten.reihe} wert={(t) => t.freigabenGefragt} zeige={zahl} />
            </div>
          </section>

          {/* ── Was heute scheitert ───────────────────────────────────── */}
          {daten.schlechtesteWerkzeuge.length > 0 && (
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
                    {daten.schlechtesteWerkzeuge.map((w) => (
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

      <Verbrauch />

      {/* ── Websites ─────────────────────────────────────────────────── */}
      {websites.length > 0 && <section aria-labelledby="kennzahl-websites">
        <div className="workspace-subhead kennzahl-websites-kopf">
          <h2 id="kennzahl-websites">Websites</h2>
          {reiter.length > 1 && <div className="segmente segmente--klein" role="tablist" aria-label={t("Choose website")}>
            {reiter.map(({ key: domain, label }) => (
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
          {website === "eigen" ? <WebsiteActivity sites={eigene} /> : website ? <ExterneWebsiteStats site={website} /> : null}
        </div>
      </section>}
      </div>
    </Seite>
  );
}
