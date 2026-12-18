// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";
import { Seite, Karte, Chip, Leer, Laedt, Fehler, staffel } from "@/components/seite";
import { useSprache } from "@/lib/i18n";

interface DebugLogEntry {
  time: string;
  scope: string;
  message: string;
}

function isEntry(value: unknown): value is DebugLogEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<DebugLogEntry>;
  return typeof entry.time === "string" && Number.isFinite(Date.parse(entry.time))
    && typeof entry.scope === "string" && typeof entry.message === "string";
}

async function fetchDebugLog(signal: AbortSignal): Promise<DebugLogEntry[]> {
  const token = localStorage.getItem("lukas_token");
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch("/api/lukas/debug-log", { headers, signal });
  if (!res.ok) throw new Error("log request failed");
  const entries: unknown = await res.json();
  if (!Array.isArray(entries) || !entries.every(isEntry)) throw new Error("invalid log");
  return entries;
}

export default function Diagnostics() {
  const { t, locale } = useSprache();
  const [entries, setEntries] = useState<DebugLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const current = useRef<AbortController | null>(null);

  // A slow poll must never overwrite a newer manual refresh. Keep the last
  // confirmed entries visible when the new response cannot be checked.
  const load = useCallback(async () => {
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    const timeout = setTimeout(() => request.abort(), 15000);
    try {
      const result = await fetchDebugLog(request.signal);
      if (current.current !== request) return;
      if (request.signal.aborted) throw new Error("log timeout");
      setEntries(result);
      setError(false);
    } catch {
      if (current.current === request) setError(true);
    } finally {
      clearTimeout(timeout);
      if (current.current === request) {
        current.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => { if (!current.current) void load(); }, 5000);
    return () => {
      clearInterval(id);
      current.current?.abort();
      current.current = null;
    };
  }, [load]);

  const date = new Intl.DateTimeFormat(locale, {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit",
    minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
  return (
    <Seite
      icon={AlertTriangle}
      titel={t("Diagnose")}
      unterzeile={t("Die letzten gespeicherten Fehlermeldungen. Die Liste wird alle fünf Sekunden aktualisiert.")}
      aktionen={
        <button
          type="button"
          onClick={() => void load()}
          data-testid="button-refresh-debug-log"
          className="flex items-center gap-2 rounded-full bg-muted/60 px-4 py-2 text-sm transition-colors hover:bg-muted/60"
        >
          <RefreshCw className="h-4 w-4" /> {t("Aktualisieren")}
        </button>
      }
    >
      {loading && <Laedt was={t("Protokoll wird geladen…")} />}
      {error && <Fehler text={entries.length
        ? t("Aktualisierung fehlgeschlagen. Die angezeigten Einträge können veraltet sein.")
        : t("Das Fehlerprotokoll konnte nicht geladen werden.")} />}

      <div className="space-y-3">
        {entries.map((entry, idx) => (
          <Karte key={`${entry.time}-${idx}`} verzoegerung={staffel(idx)}>
            <div className="flex gap-3" data-testid={`debug-entry-${idx}`}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip ton="schlecht">{entry.scope}</Chip>
                  <time className="text-[11px] text-muted-foreground" dateTime={entry.time}>
                    {date.format(new Date(entry.time))}
                  </time>
                </div>
                <p className="mt-2 font-mono text-[13px] leading-relaxed break-words text-foreground/90">
                  {entry.message}
                </p>
              </div>
            </div>
          </Karte>
        ))}
      </div>
      {!loading && !error && entries.length === 0 && (
        <Leer
          icon={ShieldCheck}
          titel={t("Keine gespeicherten Fehler")}
          hinweis={t("Das Protokoll enthält zurzeit keine Einträge.")}
        />
      )}
    </Seite>
  );
}
