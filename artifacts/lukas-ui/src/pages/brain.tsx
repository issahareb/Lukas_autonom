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
  ARTEN as KINDS,
  BEREICHE as AREAS,
  bereich as area,
  normalisiere as normalize,
  umfeld as environment,
  type Gehirn as Brain,
  type Knoten as Nodes,
  type Raum as Room,
} from "@/components/brain/model";
import { erschaffeSzene as createScene, type Szene as Scene } from "@/components/brain/scene";
import { GehirnEintrag as BrainEntry } from "@/components/brain/entry";
import { PageHeader } from "@/components/page-header";
import { useIsMobile } from "@/hooks/use-mobile";
import * as Dialog from "@radix-ui/react-dialog";
import "@/components/brain/brain.css";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}
function time(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? translate("Unknown")
    : new Intl.DateTimeFormat(currentLocale(), {
        dateStyle: "short",
        timeStyle: "short",
      }).format(d);
}
const color = (k: Nodes) =>
  k.art === "identitaet" ? "#e8f2ff" : AREAS[area(k.art)].farbe;

export default function BrainPage() {
  const t = useT();
  const [dataValue, setData] = useState<Brain | null>(null);
  const [layout, setLayout] = useState<{ daten: Brain; raum: Room } | null>(
    null,
  );
  const room = layout?.daten === dataValue ? (layout?.raum ?? null) : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [sceneRevision, setSceneRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [region, setRegion] = useState<number | null>(null);
  const [navigation, setNavigation] = useState<{
    id: string | null;
    verlauf: string[];
  }>({ id: null, verlauf: [] });
  const selection = navigation.id;
  const mobil = useIsMobile();
  const trigger = useRef<HTMLElement | null>(null);
  const triggerId = useRef<string | null>(null);
  const [depth, setDepth] = useState(1);
  const [movement, setMovement] = useState(
    () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [view, setView] = useState<"raum" | "liste">("raum");
  const [exported, setExported] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [help, setHelp] = useState(false);
  const [inverted, setInverted] = useState(() => {
    try {
      return localStorage.getItem("lukas_gehirn_invertiert") !== "false";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("lukas_gehirn_invertiert", String(inverted));
    } catch {
      /* Private browsing may disable storage. */
    }
  }, [inverted]);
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
  const scene = useRef<Scene | null>(null);
  const workerSequence = useRef(0);

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`${BASE}/api/lukas/gehirn`, {
      headers: authHeaders(),
      signal: abort.signal,
    })
      .then((r) => {
        if (!r.ok)
          throw new Error(
            t("Could not load memory (HTTP {v1}).", { v1: r.status }),
          );
        return r.json();
      })
      .then((g) => {
        if (!abort.signal.aborted) {
          setData(normalize(g));
          setNavigation({ id: null, verlauf: [] });
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted)
          setError(
            e instanceof Error ? apiMessage(e.message, t) : t("Memory unavailable."),
          );
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [revision]);

  useEffect(() => {
    if (!dataValue?.knoten.length) {
      setLayout(null);
      return;
    }
    const sequence = ++workerSequence.current;
    let worker: Worker | null = null;
    setLayout(null);
    setRoomError(null);
    try {
      worker = new Worker(
        new URL("../components/brain/layout.worker.ts", import.meta.url),
        { type: "module" },
      );
      worker.onmessage = (
        e: MessageEvent<{ raum?: Room; fehler?: string }>,
      ) => {
        if (sequence !== workerSequence.current) return;
        if (e.data.raum) setLayout({ daten: dataValue, raum: e.data.raum });
        else
          setRoomError(
            e.data.fehler ? t(e.data.fehler) : t("Spatial view unavailable."),
          );
        worker?.terminate();
      };
      worker.onerror = () => {
        if (sequence === workerSequence.current)
          setRoomError(
            t("Spatial view unavailable. You can find all entries in the list."),
          );
        worker?.terminate();
      };
      worker.postMessage(dataValue);
    } catch {
      setRoomError(
        t("This device cannot open the spatial view. You can find all entries in the list."),
      );
    }
    return () => {
      ++workerSequence.current;
      worker?.terminate();
    };
  }, [dataValue, sceneRevision]);

  const nodesIndex = useMemo(
    () => new Map(dataValue?.knoten.map((k) => [k.id, k]) ?? []),
    [dataValue],
  );
  const selected = selection ? (nodesIndex.get(selection) ?? null) : null;
  const visible = useMemo(
    () =>
      new Set(
        dataValue?.knoten
          .filter(
            (k) =>
              region === null ||
              k.art === "identitaet" ||
              area(k.art) === region,
          )
          .map((k) => k.id) ?? [],
      ),
    [dataValue, region],
  );
  const hits = useMemo(() => {
    const q = search.trim().toLocaleLowerCase("de");
    return q && dataValue
      ? new Set(
          dataValue.knoten
            .filter((k) =>
              `${k.titel} ${k.text} ${Object.hasOwn(KINDS, k.art) ? t(KINDS[k.art]) : k.art}`
                .toLocaleLowerCase("de")
                .includes(q),
            )
            .map((k) => k.id),
        )
      : null;
  }, [search, dataValue, t]);
  const neighbors = useMemo(
    () =>
      dataValue
        ? environment(dataValue, selection, visible, depth)
        : new Map<string, number>(),
    [dataValue, selection, visible, depth],
  );
  const counts = useMemo(
    () =>
      AREAS.map(
        (_, i) =>
          dataValue?.knoten.filter(
            (k) => k.art !== "identitaet" && area(k.art) === i,
          ).length ?? 0,
      ),
    [dataValue],
  );
  const grad = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of dataValue?.kanten ?? [])
      for (const id of [e.von, e.nach]) map.set(id, (map.get(id) ?? 0) + 1);
    return map;
  }, [dataValue]);
  const results = useMemo(
    () =>
      (dataValue?.knoten ?? [])
        .filter((k) => visible.has(k.id) && (!hits || hits.has(k.id)))
        .sort(
          (a, b) =>
            (grad.get(b.id) ?? 0) - (grad.get(a.id) ?? 0) ||
            b.gewicht - a.gewicht,
        ),
    [dataValue, visible, hits, grad],
  );
  const connections = useMemo(
    () =>
      (dataValue?.kanten ?? []).filter(
        (e) => e.von === selection || e.nach === selection,
      ),
    [dataValue, selection],
  );
  const visibleEdges = useMemo(
    () =>
      dataValue?.kanten.filter((e) => visible.has(e.von) && visible.has(e.nach))
        .length ?? 0,
    [dataValue, visible],
  );
  const choose = useCallback((id: string | null) => {
    if (id && !document.querySelector(".gehirn-reader")) {
      trigger.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      triggerId.current = id;
    }
    setNavigation((before) => ({
      id,
      verlauf:
        id && before.id && before.id !== id
          ? [...before.verlauf, before.id]
          : id
            ? before.verlauf
            : [],
    }));
    setDepth(1);
  }, []);

  useEffect(() => {
    if (
      !dataValue ||
      !room ||
      !box.current ||
      !labels.current ||
      view !== "raum"
    )
      return;
    let instance: Scene | null = null;
    try {
      instance = createScene(
        box.current,
        labels.current,
        dataValue,
        room,
        choose,
        setRoomError,
      );
      scene.current = instance;
    } catch {
      setRoomError(
        t("3D is currently unavailable on this device. Open any entry from the list."),
      );
    }
    return () => {
      instance?.dispose();
      if (scene.current === instance) scene.current = null;
    };
  }, [dataValue, room, view, choose]);
  useEffect(() => {
    scene.current?.update({
      sichtbar: visible,
      umfeld: neighbors,
      treffer: hits,
      auswahl: selection,
      bewegung: movement,
      invertiert: inverted,
    });
  }, [
    visible,
    neighbors,
    hits,
    selection,
    movement,
    inverted,
    room,
    view,
  ]);
  useEffect(() => {
    scene.current?.fokus(selection);
  }, [selection, room, view, region, depth]);
  useEffect(() => {
    setLimit(40);
  }, [search, region, selection]);
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const changed = () => {
      if (motion.matches) setMovement(false);
    };
    motion.addEventListener("change", changed);
    return () => motion.removeEventListener("change", changed);
  }, []);

  const reset = () => {
    setNavigation({ id: null, verlauf: [] });
    setSearch("");
    setRegion(null);
    setDepth(1);
    scene.current?.fokus(null);
  };
  const change = (r: number | null) => {
    setRegion(r);
    setNavigation({ id: null, verlauf: [] });
    scene.current?.fokus(null);
  };
  async function exportData() {
    setExportLoading(true);
    setError(null);
    setExported(false);
    try {
      const res = await fetch(`${BASE}/api/lukas/gehirn/vault.zip`, {
        headers: authHeaders(),
      });
      if (!res.ok)
        throw new Error(t("Export failed (HTTP {v1}).", { v1: res.status }));
      const url = URL.createObjectURL(await res.blob()),
        a = document.createElement("a");
      a.href = url;
      a.download = `lukas-gehirn-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExported(true);
    } catch (e) {
      setError(e instanceof Error ? apiMessage(e.message, t) : t("Export failed."));
    } finally {
      setExportLoading(false);
    }
  }

  async function entryAlsPdf(k: Nodes) {
    const res = await fetch(
      `${BASE}/api/lukas/gehirn/export/${encodeURIComponent(k.id)}`,
      { headers: authHeaders() },
    );
    if (!res.ok)
      throw new Error(t("PDF export failed (HTTP {v1}).", { v1: res.status }));
    const contentType = res.headers?.get?.("content-type") ?? "";
    if (contentType && !contentType.includes("application/pdf"))
      throw new Error(t("The server did not return a PDF file."));

    const blob = await res.blob();
    if (!blob.size)
      throw new Error(t("The generated PDF is empty."));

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
  function nodesLine(k: Nodes) {
    return (
      <button
        type="button"
        key={k.id}
        className="gehirn-entry"
        data-knoten-id={k.id}
        onClick={() => choose(k.id)}
        aria-pressed={selection === k.id}
      >
        <span className="gehirn-entry-dot" style={{ background: color(k) }} />
        <span className="gehirn-entry-text">
          <span>{k.titel}</span>
          <small>
            {Object.hasOwn(KINDS, k.art) ? t(KINDS[k.art]) : k.art} · {grad.get(k.id) ?? 0} {t("Connections")}
          </small>
        </span>
        <ArrowUpRight size={15} aria-hidden="true" />
      </button>
    );
  }

  const entry = selected && (
    <BrainEntry
      knoten={selected}
      verbindungen={connections.flatMap((e, i) => {
        const other = nodesIndex.get(e.von === selection ? e.nach : e.von);
        return other
          ? [
              {
                knoten: other,
                beziehung: e.von === selection ? `→ ${e.art}` : `← ${e.art}`,
                key: `${other.id}-${i}`,
              },
            ]
          : [];
      })}
      zurueck={navigation.verlauf.length > 0}
      onZurueck={() => {
        setNavigation((before) => ({
          id: before.verlauf.at(-1) ?? null,
          verlauf: before.verlauf.slice(0, -1),
        }));
        setDepth(1);
      }}
      onSchliessen={() => choose(null)}
      onWaehlen={(id) => {
        if (!visible.has(id)) setRegion(null);
        choose(id);
      }}
      tiefe={depth}
      onTiefe={setDepth}
      gefiltert={region !== null}
      onPdf={() => entryAlsPdf(selected)}
    />
  );

  return (
    <div className="gehirn-page" data-view={view}>
      <PageHeader icon={Network} title={t("Brain")} subtitle={t("Explore memories, relationships and connections.")} actions={
        <div className="gehirn-heading-actions">
          <button
            type="button"
            className="gehirn-button"
            onClick={() => setRevision((v) => v + 1)}
            disabled={loading}
          >
            <RefreshCw
              size={15}
              className={loading ? "animate-spin" : ""}
              aria-hidden="true"
            />
            <span>{t("Refresh")}</span>
          </button>
          <button
            type="button"
            className="gehirn-button"
            onClick={exportData}
            disabled={!dataValue || exportLoading}
          >
            {exportLoading ? (
              <Loader2 size={15} className="animate-spin" />
            ) : exported ? (
              <Check size={15} />
            ) : (
              <ArrowDownToLine size={15} />
            )}
            <span>{t("Obsidian vault")}</span>
          </button>
        </div>
      } />
      {error && (
        <div className="gehirn-error" role="alert">
          {error}
        </div>
      )}
      <div className="gehirn-workspace">
        <section className="gehirn-main" aria-label={t("Memory map")}>
          <div className="gehirn-steuerung">
          <div className="gehirn-toolbar">
            <label className="gehirn-search">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setNavigation({ id: null, verlauf: [] });
                }}
                placeholder={t("A memory, a topic …")}
                aria-label={t("Search the brain")}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label={t("Clear search")}
                >
                  <X size={15} />
                </button>
              )}
            </label>
            <div className="gehirn-view-switch" aria-label={t("View")}>
              <button
                type="button"
                onClick={() => setView("raum")}
                aria-pressed={view === "raum"}
              >
                <Layers3 size={15} aria-hidden="true" />
                {t("Space")}
              </button>
              <button
                type="button"
                onClick={() => setView("liste")}
                aria-pressed={view === "liste"}
              >
                <List size={15} aria-hidden="true" />
                {t("List")}
              </button>
            </div>
          </div>
          <div className="gehirn-regions" aria-label={t("Knowledge areas")}>
            <button
              type="button"
              aria-pressed={region === null}
              onClick={() => change(null)}
            >
              {t("All #2")}
            </button>
            {AREAS.map((b, i) => (
              <button
                type="button"
                key={b.name}
                aria-label={t("{v1}, {v2} entries", { v1: t(b.name), v2: counts[i] })}
                aria-pressed={region === i}
                onClick={() => change(region === i ? null : i)}
                disabled={!counts[i]}
              >
                <span style={{ background: b.farbe }} />
                {t(b.name)}
                <small>{counts[i]}</small>
              </button>
            ))}
          </div>
          </div>
          {view === "raum" ? (
            <div
              ref={stage}
              className={`gehirn-stage ${gross ? "is-expanded" : ""}`}
              data-testid="gehirn-stage"
            >
              <div className="gehirn-canvas" ref={box} />
              <div className="gehirn-labels" ref={labels} />
              <div className="gehirn-stage-top">
                <span className="gehirn-stage-caption">
                  {selected
                    ? t("CONNECTIONS IN FOCUS")
                    : region === null
                      ? t("FULL OVERVIEW")
                      : t(AREAS[region].name).toUpperCase()}
                </span>
                <button
                  type="button"
                  className="gehirn-expand"
                  onClick={() => setGross((v) => !v)}
                  aria-label={
                    gross ? t("Shrink view") : t("Expand view")
                  }
                  aria-pressed={gross}
                >
                  {gross ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                </button>
              </div>
              {((loading && !dataValue) ||
                (dataValue && dataValue.knoten.length > 0 && !room && !roomError)) && (
                <div className="gehirn-stage-message" role="status">
                  <Loader2 size={24} className="animate-spin" />
                  <span>
                    {loading
                      ? t("Loading memory … #2")
                      : t("Connections are taking shape …")}
                  </span>
                </div>
              )}
              {roomError && (
                <div className="gehirn-stage-message" role="status">
                  <Network size={28} />
                  <p>{roomError}</p>
                  <div className="gehirn-inline">
                    <button
                      type="button"
                      className="gehirn-button"
                      onClick={() => setView("liste")}
                    >
                      {t("Show entries")}
                    </button>
                    <button
                      type="button"
                      className="gehirn-button"
                      onClick={() => setSceneRevision((v) => v + 1)}
                    >
                      {t("Reload 3D")}
                    </button>
                  </div>
                </div>
              )}
              {!loading && dataValue && !dataValue.knoten.length && (
                <div className="gehirn-stage-message">
                  <Network size={28} />
                  <span>{t("Lukas’s memory map will appear here.")}</span>
                  <small>{t("No entries yet.")}</small>
                </div>
              )}
              {selected && room && !roomError && (
                <button
                  className="gehirn-dive"
                  type="button"
                  onClick={() => scene.current?.eintauchen(selected.id)}
                >
                  <ArrowUpRight size={18} /> {t("Fly to")} {selected.titel}
                </button>
              )}
              {room && !roomError && (
                <div className="gehirn-stage-bottom">
                  <button
                    type="button"
                    className="gehirn-stage-reset"
                    onClick={reset}
                  >
                    <ArrowLeft size={15} aria-hidden="true" />
                    {t("Overview")}
                  </button>
                  <div className="gehirn-stage-tools">
                    <button
                      type="button"
                      onClick={() => scene.current?.zoom(1.2)}
                      aria-label={t("Zoom out")}
                    >
                      <Minus size={17} />
                    </button>
                    <button
                      type="button"
                      onClick={() => scene.current?.zoom(0.8)}
                      aria-label={t("Zoom in")}
                    >
                      <Plus size={17} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMovement((v) => !v)}
                      aria-label={
                        movement ? t("Pause motion") : t("Start motion")
                      }
                      aria-pressed={movement}
                    >
                      {movement ? <Pause size={15} /> : <Play size={15} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHelp((v) => !v)}
                      aria-label={t("Explain this view")}
                      aria-expanded={help}
                    >
                      <CircleHelp size={17} />
                    </button>
                  </div>
                </div>
              )}
              {help && (
                <div className="gehirn-help">
                  <button
                    type="button"
                    onClick={() => setHelp(false)}
                    aria-label={t("Close help")}
                  >
                    <X size={15} />
                  </button>
                  <strong>{t("A map of Lukas’s memory")}</strong>
                  <label className="gehirn-direction">
                    <input
                      type="checkbox"
                      checked={inverted}
                      onChange={(e) => setInverted(e.target.checked)}
                    />
                    {t("Reverse rotation")}
                  </label>
                  <p>
                    {t("Drag with one finger to rotate the model. Spread two fingers to zoom in or pinch to zoom out. Drag with two fingers to pan. Tap an entry to select it. “Fly to” moves to the neuron and rotates around it. “Overview” returns to the entire network.")}
                  </p>
                  <p>
                    {t("Pulses trace selected relationships. They do not represent live activity. Fine branches are part of the node design.")}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div
              className="gehirn-list-view"
              aria-label={t("All visible entries")}
            >
              {results.slice(0, limit).map(nodesLine)}
              {results.length > limit && (
                <button
                  type="button"
                  className="gehirn-button"
                  onClick={() => setLimit((v) => v + 60)}
                >
                  {t("More entries (")}{results.length - limit})
                </button>
              )}
              {!results.length && (
                <p className="gehirn-empty">
                  {loading
                    ? t("Loading memory … #2")
                    : t("No matching entries.")}
                </p>
              )}
            </div>
          )}
          <footer className="gehirn-status">
            <span>
              <strong>{visible.size.toLocaleString("de")}</strong> {t("nodes")}
              <span className="gehirn-status-dot">·</span>
              <strong>{visibleEdges.toLocaleString("de")}</strong>{" "}
              {t("Connections")}
            </span>
            <span>
              {dataValue
                ? t("As of {v1}", { v1: time(dataValue.stand) })
                : t("Loading snapshot")}
            </span>
          </footer>
        </section>
        <aside
          className={`gehirn-inspector ${selected ? "has-selection" : ""}`}
          hidden={mobil && !!selected}
          aria-label={selected ? t("Selected entry") : t("Explore memory")}
        >
          {selected ? (
            !mobil && entry
          ) : (
            <>
              <p className="gehirn-eyebrow">
                {hits ? t("SEARCH") : t("EXPLORE")}
              </p>
              <h2>
                {hits
                  ? t("Found in memory")
                  : t("Where do you want to start?")}
              </h2>
              <p className="gehirn-inspector-intro">
                {hits
                  ? t("{v1} matching entries in the selected area.", { v1: results.length })
                  : t("Open a node and follow its connections.")}
              </p>
              {!hits && (
                <div
                  className="gehirn-distribution"
                  aria-label={t("Breakdown by knowledge area")}
                >
                  {AREAS.map((b, i) =>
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
                {results.slice(0, hits ? limit : 8).map(nodesLine)}
              </div>
              {hits && results.length > limit && (
                <button
                  type="button"
                  className="gehirn-button"
                  onClick={() => setLimit((v) => v + 40)}
                >
                  {t("More results")}
                </button>
              )}
              {!hits && results.length > 8 && (
                <button
                  type="button"
                  className="gehirn-all"
                  onClick={() => setView("liste")}
                >
                  {t("All")} {results.length} {t("View entries")}
                  <ArrowUpRight size={16} aria-hidden="true" />
                </button>
              )}
              {!results.length && !loading && (
                <p className="gehirn-note">
                  {t("No entries found. Adjust your search or the selected area.")}
                </p>
              )}
            </>
          )}
        </aside>
      </div>
      {mobil && (
        <Dialog.Root
          open={!!selected}
          onOpenChange={(pending) => {
            if (!pending) choose(null);
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="gehirn-reader-overlay" />
            <Dialog.Content
              className="gehirn-reader gehirn-inspector"
              aria-describedby={undefined}
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                // The Discover list is replaced during selection and, after closing, find its newly
                // rendered trigger.
                const goal = trigger.current?.isConnected
                  ? trigger.current
                  : (Array.from(
                      document.querySelectorAll<HTMLElement>(
                        "[data-knoten-id]",
                      ),
                    ).find(
                      (el) => el.dataset.knotenId === triggerId.current,
                    ) ??
                    document.querySelector<HTMLElement>(
                      ".gehirn-search input",
                    ));
                goal?.focus({ preventScroll: true });
              }}
            >
              <Dialog.Title className="gehirn-sr">
                {selected?.titel}
              </Dialog.Title>
              {entry}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
      <div className="gehirn-sr" role="status" aria-live="polite">
        {selected
          ? t("Selected {v1}. {v2} direct connections.", { v1: selected.titel, v2: connections.length })
          : hits
            ? t("{v1} search results.", { v1: results.length })
            : ""}
      </div>
    </div>
  );
}
