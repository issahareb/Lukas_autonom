// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { currentLocale, t as translate, useT } from "@/lib/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  Check,
  CircleHelp,
  Layers3,
  List,
  Loader2,
  Minus,
  Maximize2,
  Minimize2,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  ARTEN,
  BEREICHE,
  bereich,
  normalisiere,
  umfeld,
  type Gehirn,
  type Knoten,
  type Raum,
} from "@/components/gehirn/modell";
import { erschaffeSzene, type Szene } from "@/components/gehirn/szene";
import { GehirnEintrag } from "@/components/gehirn/eintrag";
import { PageHeader } from "@/components/page-header";
import { useIsMobile } from "@/hooks/use-mobile";
import * as Dialog from "@radix-ui/react-dialog";
import "@/components/gehirn/gehirn.css";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}
function zeit(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? translate("Unbekannt")
    : new Intl.DateTimeFormat(currentLocale(), {
        dateStyle: "short",
        timeStyle: "short",
      }).format(d);
}
const farbe = (k: Knoten) =>
  k.art === "identitaet" ? "#e8f2ff" : BEREICHE[bereich(k.art)].farbe;

export default function GehirnSeite() {
  const t = useT();
  const [daten, setDaten] = useState<Gehirn | null>(null);
  const [layout, setLayout] = useState<{ daten: Gehirn; raum: Raum } | null>(
    null,
  );
  const raum = layout?.daten === daten ? (layout?.raum ?? null) : null;
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [raumFehler, setRaumFehler] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [szeneRevision, setSzeneRevision] = useState(0);
  const [suche, setSuche] = useState("");
  const [region, setRegion] = useState<number | null>(null);
  const [navigation, setNavigation] = useState<{
    id: string | null;
    verlauf: string[];
  }>({ id: null, verlauf: [] });
  const auswahl = navigation.id;
  const mobil = useIsMobile();
  const ausloeser = useRef<HTMLElement | null>(null);
  const ausloeserId = useRef<string | null>(null);
  const [tiefe, setTiefe] = useState(1);
  const [bewegung, setBewegung] = useState(
    () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [ansicht, setAnsicht] = useState<"raum" | "liste">("raum");
  const [exportiert, setExportiert] = useState(false);
  const [exportLaedt, setExportLaedt] = useState(false);
  const [hilfe, setHilfe] = useState(false);
  const [invertiert, setInvertiert] = useState(() => {
    try {
      return localStorage.getItem("lukas_gehirn_invertiert") !== "false";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("lukas_gehirn_invertiert", String(invertiert));
    } catch {
      /* Private browsing may disable storage. */
    }
  }, [invertiert]);
  const [gross, setGross] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stage.current,
      scroller = el?.closest(".app-scroll");
    if (gross && el && scroller)
      scroller.scrollTo({
        top:
          scroller.scrollTop +
          el.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top,
        behavior: "instant",
      });
  }, [gross]);
  const [limit, setLimit] = useState(40);
  const box = useRef<HTMLDivElement>(null),
    labels = useRef<HTMLDivElement>(null);
  const szene = useRef<Szene | null>(null);
  const workerSequence = useRef(0);

  useEffect(() => {
    const abort = new AbortController();
    setLaedt(true);
    setFehler(null);
    fetch(`${BASE}/api/lukas/gehirn`, {
      headers: authHeaders(),
      signal: abort.signal,
    })
      .then((r) => {
        if (!r.ok)
          throw new Error(
            t("Gedächtnis konnte nicht geladen werden (HTTP {v1}).", { v1: r.status }),
          );
        return r.json();
      })
      .then((g) => {
        if (!abort.signal.aborted) {
          setDaten(normalisiere(g));
          setNavigation({ id: null, verlauf: [] });
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted)
          setFehler(
            e instanceof Error ? apiMessage(e.message, t) : t("Gedächtnis nicht erreichbar."),
          );
      })
      .finally(() => {
        if (!abort.signal.aborted) setLaedt(false);
      });
    return () => abort.abort();
  }, [revision]);

  useEffect(() => {
    if (!daten?.knoten.length) {
      setLayout(null);
      return;
    }
    const sequence = ++workerSequence.current;
    let worker: Worker | null = null;
    setLayout(null);
    setRaumFehler(null);
    try {
      worker = new Worker(
        new URL("../components/gehirn/layout.worker.ts", import.meta.url),
        { type: "module" },
      );
      worker.onmessage = (
        e: MessageEvent<{ raum?: Raum; fehler?: string }>,
      ) => {
        if (sequence !== workerSequence.current) return;
        if (e.data.raum) setLayout({ daten, raum: e.data.raum });
        else
          setRaumFehler(
            e.data.fehler ? t(e.data.fehler) : t("Die Raumansicht ist nicht verfügbar."),
          );
        worker?.terminate();
      };
      worker.onerror = () => {
        if (sequence === workerSequence.current)
          setRaumFehler(
            t("Die Raumansicht ist nicht verfügbar. Alle Einträge findest du in der Liste."),
          );
        worker?.terminate();
      };
      worker.postMessage(daten);
    } catch {
      setRaumFehler(
        t("Dieses Gerät kann die Raumansicht nicht öffnen. Alle Einträge findest du in der Liste."),
      );
    }
    return () => {
      ++workerSequence.current;
      worker?.terminate();
    };
  }, [daten, szeneRevision]);

  const knotenIndex = useMemo(
    () => new Map(daten?.knoten.map((k) => [k.id, k]) ?? []),
    [daten],
  );
  const gewaehlt = auswahl ? (knotenIndex.get(auswahl) ?? null) : null;
  const sichtbar = useMemo(
    () =>
      new Set(
        daten?.knoten
          .filter(
            (k) =>
              region === null ||
              k.art === "identitaet" ||
              bereich(k.art) === region,
          )
          .map((k) => k.id) ?? [],
      ),
    [daten, region],
  );
  const treffer = useMemo(() => {
    const q = suche.trim().toLocaleLowerCase("de");
    return q && daten
      ? new Set(
          daten.knoten
            .filter((k) =>
              `${k.titel} ${k.text} ${Object.hasOwn(ARTEN, k.art) ? t(ARTEN[k.art]) : k.art}`
                .toLocaleLowerCase("de")
                .includes(q),
            )
            .map((k) => k.id),
        )
      : null;
  }, [suche, daten, t]);
  const nachbarn = useMemo(
    () =>
      daten
        ? umfeld(daten, auswahl, sichtbar, tiefe)
        : new Map<string, number>(),
    [daten, auswahl, sichtbar, tiefe],
  );
  const counts = useMemo(
    () =>
      BEREICHE.map(
        (_, i) =>
          daten?.knoten.filter(
            (k) => k.art !== "identitaet" && bereich(k.art) === i,
          ).length ?? 0,
      ),
    [daten],
  );
  const grad = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of daten?.kanten ?? [])
      for (const id of [e.von, e.nach]) map.set(id, (map.get(id) ?? 0) + 1);
    return map;
  }, [daten]);
  const ergebnisse = useMemo(
    () =>
      (daten?.knoten ?? [])
        .filter((k) => sichtbar.has(k.id) && (!treffer || treffer.has(k.id)))
        .sort(
          (a, b) =>
            (grad.get(b.id) ?? 0) - (grad.get(a.id) ?? 0) ||
            b.gewicht - a.gewicht,
        ),
    [daten, sichtbar, treffer, grad],
  );
  const verbindungen = useMemo(
    () =>
      (daten?.kanten ?? []).filter(
        (e) => e.von === auswahl || e.nach === auswahl,
      ),
    [daten, auswahl],
  );
  const sichtbareKanten = useMemo(
    () =>
      daten?.kanten.filter((e) => sichtbar.has(e.von) && sichtbar.has(e.nach))
        .length ?? 0,
    [daten, sichtbar],
  );
  const waehle = useCallback((id: string | null) => {
    if (id && !document.querySelector(".gehirn-reader")) {
      ausloeser.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      ausloeserId.current = id;
    }
    setNavigation((vorher) => ({
      id,
      verlauf:
        id && vorher.id && vorher.id !== id
          ? [...vorher.verlauf, vorher.id]
          : id
            ? vorher.verlauf
            : [],
    }));
    setTiefe(1);
  }, []);

  useEffect(() => {
    if (
      !daten ||
      !raum ||
      !box.current ||
      !labels.current ||
      ansicht !== "raum"
    )
      return;
    let instance: Szene | null = null;
    try {
      instance = erschaffeSzene(
        box.current,
        labels.current,
        daten,
        raum,
        waehle,
        setRaumFehler,
      );
      szene.current = instance;
    } catch {
      setRaumFehler(
        t("3D ist auf diesem Gerät gerade nicht verfügbar. Du kannst alle Einträge in der Liste öffnen."),
      );
    }
    return () => {
      instance?.dispose();
      if (szene.current === instance) szene.current = null;
    };
  }, [daten, raum, ansicht, waehle]);
  useEffect(() => {
    szene.current?.update({
      sichtbar,
      umfeld: nachbarn,
      treffer,
      auswahl,
      bewegung,
      invertiert,
    });
  }, [
    sichtbar,
    nachbarn,
    treffer,
    auswahl,
    bewegung,
    invertiert,
    raum,
    ansicht,
  ]);
  useEffect(() => {
    szene.current?.fokus(auswahl);
  }, [auswahl, raum, ansicht, region, tiefe]);
  useEffect(() => {
    setLimit(40);
  }, [suche, region, auswahl]);
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const changed = () => {
      if (motion.matches) setBewegung(false);
    };
    motion.addEventListener("change", changed);
    return () => motion.removeEventListener("change", changed);
  }, []);

  const reset = () => {
    setNavigation({ id: null, verlauf: [] });
    setSuche("");
    setRegion(null);
    setTiefe(1);
    szene.current?.fokus(null);
  };
  const wechseln = (r: number | null) => {
    setRegion(r);
    setNavigation({ id: null, verlauf: [] });
    szene.current?.fokus(null);
  };
  async function exportieren() {
    setExportLaedt(true);
    setFehler(null);
    setExportiert(false);
    try {
      const res = await fetch(`${BASE}/api/lukas/gehirn/vault.zip`, {
        headers: authHeaders(),
      });
      if (!res.ok)
        throw new Error(t("Export fehlgeschlagen (HTTP {v1}).", { v1: res.status }));
      const url = URL.createObjectURL(await res.blob()),
        a = document.createElement("a");
      a.href = url;
      a.download = `lukas-gehirn-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportiert(true);
    } catch (e) {
      setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Export fehlgeschlagen."));
    } finally {
      setExportLaedt(false);
    }
  }

  async function eintragAlsPdf(k: Knoten) {
    const res = await fetch(
      `${BASE}/api/lukas/gehirn/export/${encodeURIComponent(k.id)}`,
      { headers: authHeaders() },
    );
    if (!res.ok)
      throw new Error(t("PDF-Export fehlgeschlagen (HTTP {v1}).", { v1: res.status }));
    const contentType = res.headers?.get?.("content-type") ?? "";
    if (contentType && !contentType.includes("application/pdf"))
      throw new Error(t("Der Server hat keine PDF-Datei zurückgegeben."));

    const blob = await res.blob();
    if (!blob.size)
      throw new Error(t("Die erzeugte PDF-Datei ist leer."));

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const disposition = res.headers?.get?.("content-disposition") ?? "";
    const match = disposition.match(/filename="([^"]+)"/i);
    a.href = url;
    a.download =
      match?.[1] ||
      `lukas-${k.titel
        .replace(/[^a-zA-Z0-9äöüÄÖÜß _.-]+/g, " ")
        .trim()
        .replace(/\s+/g, "-")
        .slice(0, 72) || "thema"}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function knotenZeile(k: Knoten) {
    return (
      <button
        type="button"
        key={k.id}
        className="gehirn-entry"
        data-knoten-id={k.id}
        onClick={() => waehle(k.id)}
        aria-pressed={auswahl === k.id}
      >
        <span className="gehirn-entry-dot" style={{ background: farbe(k) }} />
        <span className="gehirn-entry-text">
          <span>{k.titel}</span>
          <small>
            {Object.hasOwn(ARTEN, k.art) ? t(ARTEN[k.art]) : k.art} · {grad.get(k.id) ?? 0} {t("Verbindungen")}
          </small>
        </span>
        <ArrowUpRight size={15} aria-hidden="true" />
      </button>
    );
  }

  const eintrag = gewaehlt && (
    <GehirnEintrag
      knoten={gewaehlt}
      verbindungen={verbindungen.flatMap((e, i) => {
        const other = knotenIndex.get(e.von === auswahl ? e.nach : e.von);
        return other
          ? [
              {
                knoten: other,
                beziehung: e.von === auswahl ? `→ ${e.art}` : `← ${e.art}`,
                key: `${other.id}-${i}`,
              },
            ]
          : [];
      })}
      zurueck={navigation.verlauf.length > 0}
      onZurueck={() => {
        setNavigation((vorher) => ({
          id: vorher.verlauf.at(-1) ?? null,
          verlauf: vorher.verlauf.slice(0, -1),
        }));
        setTiefe(1);
      }}
      onSchliessen={() => waehle(null)}
      onWaehlen={(id) => {
        if (!sichtbar.has(id)) setRegion(null);
        waehle(id);
      }}
      tiefe={tiefe}
      onTiefe={setTiefe}
      gefiltert={region !== null}
      onPdf={() => eintragAlsPdf(gewaehlt)}
    />
  );

  return (
    <div className="gehirn-page" data-view={ansicht}>
      <PageHeader icon={Network} title={t("Gehirn")} subtitle={t("Erinnerungen, Beziehungen und Zusammenhänge erkunden.")} actions={
        <div className="gehirn-heading-actions">
          <button
            type="button"
            className="gehirn-button"
            onClick={() => setRevision((v) => v + 1)}
            disabled={laedt}
          >
            <RefreshCw
              size={15}
              className={laedt ? "animate-spin" : ""}
              aria-hidden="true"
            />
            <span>{t("Aktualisieren")}</span>
          </button>
          <button
            type="button"
            className="gehirn-button"
            onClick={exportieren}
            disabled={!daten || exportLaedt}
          >
            {exportLaedt ? (
              <Loader2 size={15} className="animate-spin" />
            ) : exportiert ? (
              <Check size={15} />
            ) : (
              <ArrowDownToLine size={15} />
            )}
            <span>{t("Obsidian-Vault")}</span>
          </button>
        </div>
      } />
      {fehler && (
        <div className="gehirn-error" role="alert">
          {fehler}
        </div>
      )}
      <div className="gehirn-workspace">
        <section className="gehirn-main" aria-label={t("Gedächtniskarte")}>
          <div className="gehirn-steuerung">
          <div className="gehirn-toolbar">
            <label className="gehirn-search">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                value={suche}
                onChange={(e) => {
                  setSuche(e.target.value);
                  setNavigation({ id: null, verlauf: [] });
                }}
                placeholder={t("Eine Erinnerung, ein Thema …")}
                aria-label={t("Im Gehirn suchen")}
              />
              {suche && (
                <button
                  type="button"
                  onClick={() => setSuche("")}
                  aria-label={t("Suche löschen")}
                >
                  <X size={15} />
                </button>
              )}
            </label>
            <div className="gehirn-view-switch" aria-label={t("Darstellung")}>
              <button
                type="button"
                onClick={() => setAnsicht("raum")}
                aria-pressed={ansicht === "raum"}
              >
                <Layers3 size={15} aria-hidden="true" />
                {t("Raum")}
              </button>
              <button
                type="button"
                onClick={() => setAnsicht("liste")}
                aria-pressed={ansicht === "liste"}
              >
                <List size={15} aria-hidden="true" />
                {t("Liste")}
              </button>
            </div>
          </div>
          <div className="gehirn-regions" aria-label={t("Wissensbereiche")}>
            <button
              type="button"
              aria-pressed={region === null}
              onClick={() => wechseln(null)}
            >
              {t("Alles")}
            </button>
            {BEREICHE.map((b, i) => (
              <button
                type="button"
                key={b.name}
                aria-label={t("{v1}, {v2} Einträge", { v1: t(b.name), v2: counts[i] })}
                aria-pressed={region === i}
                onClick={() => wechseln(region === i ? null : i)}
                disabled={!counts[i]}
              >
                <span style={{ background: b.farbe }} />
                {t(b.name)}
                <small>{counts[i]}</small>
              </button>
            ))}
          </div>
          </div>
          {ansicht === "raum" ? (
            <div
              ref={stage}
              className={`gehirn-stage ${gross ? "is-expanded" : ""}`}
              data-testid="gehirn-stage"
            >
              <div className="gehirn-canvas" ref={box} />
              <div className="gehirn-labels" ref={labels} />
              <div className="gehirn-stage-top">
                <span className="gehirn-stage-caption">
                  {gewaehlt
                    ? t("VERBINDUNGEN IM FOKUS")
                    : region === null
                      ? t("DAS GANZE IM BLICK")
                      : t(BEREICHE[region].name).toUpperCase()}
                </span>
                <button
                  type="button"
                  className="gehirn-expand"
                  onClick={() => setGross((v) => !v)}
                  aria-label={
                    gross ? t("Ansicht verkleinern") : t("Ansicht vergrößern")
                  }
                  aria-pressed={gross}
                >
                  {gross ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                </button>
              </div>
              {((laedt && !daten) ||
                (daten && daten.knoten.length > 0 && !raum && !raumFehler)) && (
                <div className="gehirn-stage-message" role="status">
                  <Loader2 size={24} className="animate-spin" />
                  <span>
                    {laedt
                      ? t("Gedächtnis wird geladen …")
                      : t("Verbindungen nehmen Form an …")}
                  </span>
                </div>
              )}
              {raumFehler && (
                <div className="gehirn-stage-message" role="status">
                  <Network size={28} />
                  <p>{raumFehler}</p>
                  <div className="gehirn-inline">
                    <button
                      type="button"
                      className="gehirn-button"
                      onClick={() => setAnsicht("liste")}
                    >
                      {t("Einträge anzeigen")}
                    </button>
                    <button
                      type="button"
                      className="gehirn-button"
                      onClick={() => setSzeneRevision((v) => v + 1)}
                    >
                      {t("3D erneut laden")}
                    </button>
                  </div>
                </div>
              )}
              {!laedt && daten && !daten.knoten.length && (
                <div className="gehirn-stage-message">
                  <Network size={28} />
                  <span>{t("Hier entsteht Lukas’ Gedächtniskarte.")}</span>
                  <small>{t("Noch keine Einträge vorhanden.")}</small>
                </div>
              )}
              {gewaehlt && raum && !raumFehler && (
                <button
                  className="gehirn-dive"
                  type="button"
                  onClick={() => szene.current?.eintauchen(gewaehlt.id)}
                >
                  <ArrowUpRight size={18} /> {t("Hineinfliegen:")} {gewaehlt.titel}
                </button>
              )}
              {raum && !raumFehler && (
                <div className="gehirn-stage-bottom">
                  <button
                    type="button"
                    className="gehirn-stage-reset"
                    onClick={reset}
                  >
                    <ArrowLeft size={15} aria-hidden="true" />
                    {t("Überblick")}
                  </button>
                  <div className="gehirn-stage-tools">
                    <button
                      type="button"
                      onClick={() => szene.current?.zoom(1.2)}
                      aria-label={t("Herauszoomen")}
                    >
                      <Minus size={17} />
                    </button>
                    <button
                      type="button"
                      onClick={() => szene.current?.zoom(0.8)}
                      aria-label={t("Hineinzoomen")}
                    >
                      <Plus size={17} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setBewegung((v) => !v)}
                      aria-label={
                        bewegung ? t("Bewegung pausieren") : t("Bewegung starten")
                      }
                      aria-pressed={bewegung}
                    >
                      {bewegung ? <Pause size={15} /> : <Play size={15} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHilfe((v) => !v)}
                      aria-label={t("Darstellung erklären")}
                      aria-expanded={hilfe}
                    >
                      <CircleHelp size={17} />
                    </button>
                  </div>
                </div>
              )}
              {hilfe && (
                <div className="gehirn-help">
                  <button
                    type="button"
                    onClick={() => setHilfe(false)}
                    aria-label={t("Hilfe schließen")}
                  >
                    <X size={15} />
                  </button>
                  <strong>{t("Eine Karte seines Gedächtnisses")}</strong>
                  <label className="gehirn-direction">
                    <input
                      type="checkbox"
                      checked={invertiert}
                      onChange={(e) => setInvertiert(e.target.checked)}
                    />
                    {t("Drehrichtung umkehren")}
                  </label>
                  <p>
                    {t("Mit einem Finger das Modell drehen. Zwei Finger auseinander zoomt hinein, zusammen zoomt heraus. Mit zwei Fingern gemeinsam verschieben. Tippen wählt einen Eintrag. „Hineinfliegen“ bringt dich an dieses Neuron und dreht anschließend um dieses Neuron. „Überblick“ führt zurück zum gesamten Netzwerk.")}
                  </p>
                  <p>
                    {t("Die Impulse zeichnen ausgewählte Beziehungen nach. Sie zeigen keine Live-Aktivität. Feine Verästelungen gehören zur Gestaltung der Knoten.")}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div
              className="gehirn-list-view"
              aria-label={t("Alle sichtbaren Einträge")}
            >
              {ergebnisse.slice(0, limit).map(knotenZeile)}
              {ergebnisse.length > limit && (
                <button
                  type="button"
                  className="gehirn-button"
                  onClick={() => setLimit((v) => v + 60)}
                >
                  {t("Weitere Einträge (")}{ergebnisse.length - limit})
                </button>
              )}
              {!ergebnisse.length && (
                <p className="gehirn-empty">
                  {laedt
                    ? t("Gedächtnis wird geladen …")
                    : t("Keine passenden Einträge.")}
                </p>
              )}
            </div>
          )}
          <footer className="gehirn-status">
            <span>
              <strong>{sichtbar.size.toLocaleString("de")}</strong> {t("Knoten")}
              <span className="gehirn-status-dot">·</span>
              <strong>{sichtbareKanten.toLocaleString("de")}</strong>{" "}
              {t("Verbindungen")}
            </span>
            <span>
              {daten
                ? t("Stand {v1}", { v1: zeit(daten.stand) })
                : t("Momentaufnahme wird geladen")}
            </span>
          </footer>
        </section>
        <aside
          className={`gehirn-inspector ${gewaehlt ? "has-selection" : ""}`}
          hidden={mobil && !!gewaehlt}
          aria-label={gewaehlt ? t("Ausgewählter Eintrag") : t("Gedächtnis erkunden")}
        >
          {gewaehlt ? (
            !mobil && eintrag
          ) : (
            <>
              <p className="gehirn-eyebrow">
                {treffer ? t("SUCHE") : t("ENTDECKEN")}
              </p>
              <h2>
                {treffer
                  ? t("Gefunden im Gedächtnis")
                  : t("Wo möchtest du anfangen?")}
              </h2>
              <p className="gehirn-inspector-intro">
                {treffer
                  ? t("{v1} passende Einträge im gewählten Bereich.", { v1: ergebnisse.length })
                  : t("Öffne einen Knoten und folge seinen Verbindungen.")}
              </p>
              {!treffer && (
                <div
                  className="gehirn-distribution"
                  aria-label={t("Anteile der Wissensbereiche")}
                >
                  {BEREICHE.map((b, i) =>
                    counts[i] ? (
                      <span
                        key={b.name}
                        style={{ flex: counts[i], background: b.farbe }}
                        title={`${t(b.name)}: ${counts[i]}`}
                      />
                    ) : null,
                  )}
                </div>
              )}
              <div className="gehirn-discovery-list">
                {ergebnisse.slice(0, treffer ? limit : 8).map(knotenZeile)}
              </div>
              {treffer && ergebnisse.length > limit && (
                <button
                  type="button"
                  className="gehirn-button"
                  onClick={() => setLimit((v) => v + 40)}
                >
                  {t("Weitere Treffer")}
                </button>
              )}
              {!treffer && ergebnisse.length > 8 && (
                <button
                  type="button"
                  className="gehirn-all"
                  onClick={() => setAnsicht("liste")}
                >
                  {t("Alle")} {ergebnisse.length} {t("Einträge ansehen")}
                  <ArrowUpRight size={16} aria-hidden="true" />
                </button>
              )}
              {!ergebnisse.length && !laedt && (
                <p className="gehirn-note">
                  {t("Keine Einträge gefunden. Passe die Suche oder den Bereich an.")}
                </p>
              )}
            </>
          )}
        </aside>
      </div>
      {mobil && (
        <Dialog.Root
          open={!!gewaehlt}
          onOpenChange={(offen) => {
            if (!offen) waehle(null);
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="gehirn-reader-overlay" />
            <Dialog.Content
              className="gehirn-reader gehirn-inspector"
              aria-describedby={undefined}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                // Die Entdecken-Liste wird während der Auswahl ersetzt.
                // Nach dem Schließen ihren neu gerenderten Auslöser finden.
                const ziel = ausloeser.current?.isConnected
                  ? ausloeser.current
                  : (Array.from(
                      document.querySelectorAll<HTMLElement>(
                        "[data-knoten-id]",
                      ),
                    ).find(
                      (el) => el.dataset.knotenId === ausloeserId.current,
                    ) ??
                    document.querySelector<HTMLElement>(
                      ".gehirn-search input",
                    ));
                ziel?.focus({ preventScroll: true });
              }}
            >
              <Dialog.Title className="gehirn-sr">
                {gewaehlt?.titel}
              </Dialog.Title>
              {eintrag}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
      <div className="gehirn-sr" role="status" aria-live="polite">
        {gewaehlt
          ? t("{v1} ausgewählt. {v2} direkte Verbindungen.", { v1: gewaehlt.titel, v2: verbindungen.length })
          : treffer
            ? t("{v1} Suchtreffer.", { v1: ergebnisse.length })
            : ""}
      </div>
    </div>
  );
}
