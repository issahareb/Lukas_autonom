// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Bike, Car, Footprints, RotateCcw, TrainFront } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { amount, axis, course, mapLinks, work, type Calculator, type Chart, type Figure, type Route } from "@/lib/chat-figures";
import "./chat-figure.css";

/** A chart, a calculator or a route inside an answer. */
export function ChatFigure({ figure }: { figure: Figure }) {
  if (figure.kind === "route") return <Routed one={figure} />;
  return figure.kind === "calculator" ? <Calculating one={figure} /> : <Charted one={figure} />;
}

/** The answer is still being written, and half a picture is none. */
export function FigureComing() {
  const { t } = useLanguage();
  return <div className="figure figure-coming" role="status">{t("Lukas zeichnet …")}</div>;
}

const WAYS = { car: [Car, "Mit dem Auto"], transit: [TrainFront, "Mit Bus und Bahn"], walk: [Footprints, "Zu Fuß"], bike: [Bike, "Mit dem Fahrrad"] } as const;

/** One tap starts the navigation. Apple devices bring their own maps, everywhere else Google's are the usual ones. */
function Routed({ one }: { one: Route }) {
  const { t } = useLanguage();
  const links = mapLinks(one), [Icon, way] = WAYS[one.by], apple = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
  const open = (href: string, name: string, className: string) => <a href={href} target="_blank" rel="noopener noreferrer" className={className}>{name}</a>;
  return <figure className="figure figure-route">
    <Icon aria-hidden size={20} />
    <figcaption>{one.to}<span>{one.from ? t("ab {start}", { start: one.from }) + " · " : ""}{t(way)}</span></figcaption>
    <p>{open(apple ? links.apple : links.google, t("Route starten"), "figure-go")}{apple ? open(links.google, t("In Google Maps"), "figure-other") : open(links.apple, t("In Apple Karten"), "figure-other")}</p>
  </figure>;
}

const colour = (place: number) => `var(--series-${place + 1})`;

function Charted({ one }: { one: Chart }) {
  const { t, locale } = useLanguage();
  const single = one.series.length === 1, values = one.series[0]!.values;
  // Long names stand better beside a bar than below a column.
  const rows = one.type === "share" || one.type === "bar" && single && values.every(value => value !== null && value >= 0) && one.labels.some(label => label.length > 9);
  return <figure className="figure">
    {one.title && <figcaption>{one.title}</figcaption>}
    {!single && <ul className="figure-legend">{one.series.map((series, i) => <li key={i}><i data-line={one.type === "line" || undefined} style={{ background: colour(i) }} />{series.name}</li>)}</ul>}
    {rows ? <Rows one={one} /> : <Plot one={one} />}
    <details>
      <summary>{t("Zahlen anzeigen")}</summary>
      <div className="chat-table-scroll" tabIndex={0} aria-label={t("Tabelle horizontal scrollen")}><table>
        <thead><tr><th />{one.series.map((series, i) => <th key={i}>{series.name || one.unit}</th>)}</tr></thead>
        <tbody>{one.labels.map((label, i) => <tr key={i}><td>{label}</td>{one.series.map((series, j) => <td key={j}>{amount(series.values[i]!, one.unit, locale)}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  </figure>;
}

function Rows({ one }: { one: Chart }) {
  const { locale } = useLanguage();
  const values = one.series[0]!.values.map(value => value ?? 0), share = one.type === "share";
  const whole = values.reduce((a, b) => a + b, 0), most = Math.max(...values) || 1;
  // The parts of a whole read best from the biggest to the smallest. Other rows may have an order of their own.
  const order = values.map((_, i) => i);
  if (share) order.sort((a, b) => values[b]! - values[a]!);
  return <ul className="figure-rows">{order.map(i => <li key={i}>
    <span>{one.labels[i]}</span>
    <b>{share ? (values[i]! / whole).toLocaleString(locale, { style: "percent", maximumFractionDigits: values[i]! / whole < 0.1 ? 1 : 0 }) : amount(values[i]!, one.unit, locale)}</b>
    <i title={amount(values[i]!, one.unit, locale)}><i style={{ width: `${values[i]! / (share ? whole : most) * 100}%` }} /></i>
  </li>)}</ul>;
}

const HEIGHT = 220, LEFT = 52, RIGHT = 14, TOP = 12, BOTTOM = 26;

function useWidth() {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => { if (element.clientWidth) setWidth(element.clientWidth); };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return [box, width] as const;
}

/** Columns or lines. The place under the pointer shows its numbers, all rows at once. */
function Plot({ one }: { one: Chart }) {
  const { locale } = useLanguage();
  const [box, width] = useWidth(), [at, setAt] = useState<number | null>(null);
  const all = one.series.flatMap(series => series.values.filter(value => value !== null));
  const ticks = axis(Math.min(...all), Math.max(...all)), low = ticks[0]!, high = ticks.at(-1)!;
  const count = one.labels.length, line = one.type === "line", room = width - LEFT - RIGHT;
  const slot = room / (line ? Math.max(1, count - 1) : count);
  const x = (i: number) => LEFT + (line ? i * slot : (i + 0.5) * slot);
  const y = (value: number) => TOP + (high - value) / (high - low) * (HEIGHT - TOP - BOTTOM);
  const compact = high >= 10_000 || low <= -10_000;
  const each = Math.max(1, Math.ceil(count * 58 / room));
  const bar = Math.min(24, Math.max(2, (slot * 0.7 - (one.series.length - 1) * 2) / one.series.length));

  const follow = (event: PointerEvent<SVGSVGElement>) => {
    const place = event.clientX - event.currentTarget.getBoundingClientRect().left - LEFT;
    setAt(Math.min(count - 1, Math.max(0, line ? Math.round(place / slot) : Math.floor(place / slot))));
  };
  const step = (event: KeyboardEvent) => {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    setAt(old => old === null ? (by > 0 ? 0 : count - 1) : Math.min(count - 1, Math.max(0, old + by)));
  };

  return <div className="figure-plot" ref={box}>
    <svg width={width} height={HEIGHT} role="img" aria-label={one.title || one.series.map(series => series.name).join(", ")} tabIndex={0}
      onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setAt(null)} onKeyDown={step} onBlur={() => setAt(null)}>
      {ticks.map(tick => <g key={tick}>
        <line className={tick === 0 ? "figure-base" : "figure-grid"} x1={LEFT} x2={width - RIGHT} y1={y(tick)} y2={y(tick)} />
        <text x={LEFT - 8} y={y(tick) + 4} textAnchor="end">{tick.toLocaleString(locale, compact ? { notation: "compact" } : { maximumFractionDigits: 2 })}</text>
      </g>)}
      {one.labels.map((label, i) => i % each === 0 && <text key={i} x={x(i)} y={HEIGHT - 6} textAnchor={line && i === 0 ? "start" : line && i === count - 1 ? "end" : "middle"}>{label.length > 12 ? label.slice(0, 11) + "…" : label}</text>)}
      {at !== null && line && <line className="figure-hair" x1={x(at)} x2={x(at)} y1={TOP} y2={HEIGHT - BOTTOM} />}
      {one.series.map((series, s) => line
        ? <g key={s}>
            <path d={path(series.values.map((value, i) => ({ x: x(i), y: value === null ? null : y(value) })))} stroke={colour(s)} />
            {series.values.map((value, i) => value !== null && (i === at || count === 1 || i === count - 1 && at === null) && <circle key={i} cx={x(i)} cy={y(value)} r={4.5} fill={colour(s)} />)}
          </g>
        : series.values.map((value, i) => value !== null && value !== 0 && <path key={`${s}-${i}`} className="figure-bar" data-dim={at !== null && at !== i || undefined} fill={colour(s)}
            d={column(x(i) - (one.series.length * (bar + 2) - 2) / 2 + s * (bar + 2), bar, y(0), y(value))} />))}
    </svg>
    {at !== null && <div className="figure-tip" style={x(at) > width / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }}>
      <span>{one.labels[at]}</span>
      {one.series.map((series, i) => <p key={i}>{one.series.length > 1 && <i style={{ background: colour(i) }} />}<b>{amount(series.values[at]!, one.unit, locale)}</b> {series.name}</p>)}
    </div>}
  </div>;
}

/** Rounded where the value ends, straight where all begin. */
function column(x: number, width: number, base: number, end: number): string {
  const r = Math.min(4, width / 2, Math.abs(base - end)), inward = end < base ? r : -r;
  return `M${x} ${base}V${end + inward}Q${x} ${end} ${x + r} ${end}H${x + width - r}Q${x + width} ${end} ${x + width} ${end + inward}V${base}Z`;
}
/** A place without a value leaves a gap. */
function path(points: { x: number; y: number | null }[]): string {
  let pen = "M";
  return points.map(point => { if (point.y === null) { pen = "M"; return ""; } const part = `${pen}${point.x.toFixed(1)} ${point.y.toFixed(1)}`; pen = "L"; return part; }).join("");
}

function Calculating({ one }: { one: Calculator }) {
  const { t, locale } = useLanguage(), id = useId();
  const given = useMemo(() => Object.fromEntries(one.inputs.map(input => [input.id, input.value])), [one]);
  const [moved, setMoved] = useState<Record<string, number>>({}), [last, setLast] = useState(one.inputs[0]!.id);
  const settings = { ...given, ...moved }, values = work(one, settings), main = one.results.find(result => result.main)!;
  const others = one.results.filter(result => !result.main);
  return <section className="figure figure-calculator" aria-label={one.title || main.name}>
    {one.title && <p className="figure-title">{one.title}</p>}
    <div className="figure-result" aria-live="polite">
      <span>{main.name}</span>
      <strong>{amount(values[main.id] ?? null, main.unit, locale)}</strong>
    </div>
    {others.length > 0 && <dl>{others.map(result => <div key={result.id}><dt>{result.name}</dt><dd>{amount(values[result.id] ?? null, result.unit, locale)}</dd></div>)}</dl>}
    <Way one={one} settings={settings} along={last} />
    {one.inputs.map(input => <div className="figure-slider" key={input.id}>
      <label htmlFor={id + input.id}>{input.name}</label>
      <output htmlFor={id + input.id}>{amount(settings[input.id]!, input.unit, locale)}</output>
      <input id={id + input.id} type="range" min={input.min} max={input.max} step={input.step} value={settings[input.id]}
        aria-valuetext={amount(settings[input.id]!, input.unit, locale)}
        style={{ "--done": `${(settings[input.id]! - input.min) / (input.max - input.min) * 100}%` } as React.CSSProperties}
        onChange={event => { setLast(input.id); setMoved({ ...moved, [input.id]: Number(event.target.value) }); }} />
    </div>)}
    {Object.keys(moved).length > 0 && <button type="button" onClick={() => setMoved({})}><RotateCcw size={14} aria-hidden="true" />{t("Zurücksetzen")}</button>}
  </section>;
}

/** What the slider that was moved last does to the result, and where it stands now. */
function Way({ one, settings, along }: { one: Calculator; settings: Record<string, number>; along: string }) {
  const { t, locale } = useLanguage(), [box, width] = useWidth();
  const input = one.inputs.find(input => input.id === along)!, main = one.results.find(result => result.main)!;
  const points = course(one, settings, along), known = points.flatMap(point => point.y === null ? [] : [point.y]);
  const now = work(one, settings)[main.id] ?? null;
  if (known.length < 2) return null;
  const low = Math.min(0, ...known, now ?? 0), high = Math.max(0, ...known, now ?? 0), height = 92;
  const x = (value: number) => 6 + (value - input.min) / (input.max - input.min) * (width - 12);
  const y = (value: number) => 8 + (high - value) / (high - low || 1) * (height - 16);
  return <div className="figure-way" ref={box}>
    <svg width={width} height={height} role="img" aria-label={t("{a} abhängig von {b}", { a: main.name, b: input.name })}>
      <line className="figure-base" x1={0} x2={width} y1={y(0)} y2={y(0)} />
      <path d={path(points.map(point => ({ x: x(point.x), y: point.y === null ? null : y(point.y) })))} stroke="var(--series-1)" />
      {now !== null && <circle cx={x(settings[along]!)} cy={y(now)} r={5.5} fill="var(--series-1)" />}
    </svg>
    <p><span>{amount(input.min, input.unit, locale)}</span><span>{t("{a} abhängig von {b}", { a: main.name, b: input.name })}</span><span>{amount(input.max, input.unit, locale)}</span></p>
  </div>;
}
