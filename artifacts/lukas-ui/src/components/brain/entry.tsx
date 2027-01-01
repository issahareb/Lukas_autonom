// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowDownToLine, ArrowLeft, Check, ChevronRight, Copy, Loader2, X } from "lucide-react";
import { KINDS, AREAS, area, type Nodes } from "./model";

type Connection = { knoten: Nodes; beziehung: string; outgoing?: boolean; key: string };
type Props = {
  knoten: Nodes;
  verbindungen: Connection[];
  zurueck: boolean;
  onZurueck: () => void;
  onSchliessen: () => void;
  onWaehlen: (id: string) => void;
  tiefe: number;
  onTiefe: (depth: number) => void;
  gefiltert: boolean;
  onPdf: () => Promise<void>;
};
const colorValue = (k: Nodes) =>
  k.art === "identitaet" ? "#e8f2ff" : AREAS[area(k.art)].farbe;

/** Full text and relationships share the same navigation. */
export function BrainEntry(props: Props) {
  const t = useT();
  const { knoten: nodes, verbindungen: connections } = props;
  const [view, setView] = useState<"inhalt" | "verbindungen">("inhalt");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(40);
  const [pdfLoading, setPdfLoading] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const copySequence = useRef(0);

  useEffect(() => {
    ++copySequence.current;
    setView("inhalt");
    setCopied(false);
    setError("");
    setLimit(40);
    setPdfLoading(false);
    if (body.current) body.current.scrollTop = 0;
  }, [nodes.id]);
  useEffect(
    () => () => {
      ++copySequence.current;
    },
    [],
  );

  async function copy() {
    const sequence = ++copySequence.current;
    try {
      await navigator.clipboard.writeText(nodes.text || nodes.titel);
      if (sequence === copySequence.current) {
        setCopied(true);
        setError("");
      }
    } catch {
      if (sequence === copySequence.current)
        setError(
          t("Copying is unavailable here. Select the text and copy it manually."),
        );
    }
  }

  async function pdfExport() {
    if (pdfLoading) return;
    setPdfLoading(true);
    setError("");
    try {
      await props.onPdf();
    } catch (err) {
      setError(
        err instanceof Error ? apiMessage(err.message, t) : t("Could not create PDF."),
      );
    } finally {
      setPdfLoading(false);
    }
  }

  return (
    <>
      <div className="gehirn-reader-header">
        <div className="gehirn-inspector-top">
          <button
            type="button"
            className="gehirn-reader-back"
            onClick={props.zurueck ? props.onZurueck : props.onSchliessen}
            aria-label={
              props.zurueck ? t("Go to previous entry") : t("Back to memory map")
            }
          >
            <ArrowLeft size={18} aria-hidden="true" />
            {props.zurueck ? t("Back") : t("Map")}
          </button>
          <span className="gehirn-eyebrow" style={{ color: colorValue(nodes) }}>
            {Object.hasOwn(KINDS, nodes.art) ? t(KINDS[nodes.art]) : nodes.art}
          </span>
          <button
            type="button"
            className="gehirn-icon-button"
            onClick={props.onSchliessen}
            aria-label={t("Close selection")}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="gehirn-reader-tabs" aria-label={t("Entry view")}>
          <button
            type="button"
            aria-pressed={view === "inhalt"}
            onClick={() => setView("inhalt")}
          >
            {t("Content")}
          </button>
          <button
            type="button"
            aria-pressed={view === "verbindungen"}
            onClick={() => setView("verbindungen")}
          >
            {t("Connections")} <span>{connections.length}</span>
          </button>
        </div>
      </div>
      <div className="gehirn-reader-body" ref={body}>
        <h2>{nodes.titel}</h2>
        {view === "inhalt" ? (
          <>
            <button
              type="button"
              className="gehirn-button gehirn-copy"
              onClick={copy}
            >
              {copied ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
              {copied ? t("Copied") : t("Copy text")}
            </button>
            <button
              type="button"
              className="gehirn-button gehirn-copy"
              onClick={pdfExport}
              disabled={pdfLoading}
            >
              {pdfLoading ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : (
                <ArrowDownToLine size={16} aria-hidden="true" />
              )}
              {pdfLoading ? t("Creating PDF …") : t("Download PDF")}
            </button>
            <span className="gehirn-sr" role="status">
              {copied ? t("Text copied.") : ""}
            </span>
            {error && (
              <p className="gehirn-note" role="alert">
                {error}
              </p>
            )}
            {nodes.text ? (
              <p className="gehirn-content">{nodes.text}</p>
            ) : (
              <p className="gehirn-note">
                {t("No additional text is stored for this node.")}
              </p>
            )}
            {Object.keys(nodes.daten).length > 0 && (
              <details className="gehirn-reader-metadata">
                <summary>{t("Entry details")}</summary>
                <dl className="gehirn-metadata">
                  {Object.entries(nodes.daten).map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{String(value)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </>
        ) : (
          <>
            <div className="gehirn-connections-heading">
              <h3>{t("Direct connections")}</h3>
              <label>
                {t("Neighborhood")}
                <select
                  aria-label={t("Connection depth")}
                  value={props.tiefe}
                  onChange={(e) => props.onTiefe(Number(e.target.value))}
                >
                  <option value={1}>{t("1 level")}</option>
                  <option value={2}>{t("2 levels")}</option>
                </select>
              </label>
            </div>
            {props.gefiltert && (
              <p className="gehirn-note">
                {t("The area filter limits the map. All direct relationships appear here.")}
              </p>
            )}
            <div className="gehirn-connection-list">
              {connections
                .slice(0, limit)
                .map(({ knoten: other, beziehung: relationship, outgoing, key }) => (
                  <button
                    type="button"
                    className="gehirn-connection"
                    key={key}
                    onClick={() => props.onWaehlen(other.id)}
                  >
                    <span style={{ background: colorValue(other) }} />
                    <span>
                      <small>
                        {outgoing !== undefined && (outgoing
                          ? <ArrowRight size={14} className="inline-block align-middle" aria-label={t("Outgoing connection")} role="img" />
                          : <ArrowLeft size={14} className="inline-block align-middle" aria-label={t("Incoming connection")} role="img" />)}{" "}
                        {relationship}
                      </small>
                      <span>{other.titel}</span>
                    </span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>
                ))}
            </div>
            {!connections.length && (
              <p className="gehirn-note">
                {t("No relationships saved for this entry yet.")}
              </p>
            )}
            {connections.length > limit && (
              <button
                type="button"
                className="gehirn-button"
                onClick={() => setLimit((v) => v + 60)}
              >
                {t("More connections (")}{connections.length - limit})
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

// Preserve the existing module API for consumers.
export { BrainEntry as GehirnEintrag };
