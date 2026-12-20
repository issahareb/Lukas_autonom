// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Keep the emergency stop on the home screen and the list of unresolved
// actions available for operator review. Only the server confirms a change.
import { apiMessage } from "@/lib/api-message";
import { useT } from "@/lib/i18n";
import { useCallback, useEffect, useState } from "react";
import { OctagonX, Play, CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Stand = { aktiv: boolean; grund: string; geaendertAt: string | null; startsperre: string | null };
type Aktion = { id: number; werkzeug: string; ergebnis: string; createdAt: string };

function kopf(json = false): Record<string, string> {
  const token = localStorage.getItem("lukas_token");
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { "Content-Type": "application/json" } : {}) };
}

export function Notstopp() {
  const t = useT();
  const [stand, setStand] = useState<Stand | null>(null);
  const [unklar, setUnklar] = useState<Aktion[]>([]);
  const [fehler, setFehler] = useState("");
  const [busy, setBusy] = useState(false);

  const laden = useCallback(async () => {
    try {
      const [s, a] = await Promise.all([
        fetch(`${BASE}/api/lukas/notstopp`, { headers: kopf() }),
        fetch(`${BASE}/api/lukas/aktionen?status=unklar&limit=20`, { headers: kopf() }),
      ]);
      if (s.ok) setStand(await s.json());
      if (a.ok) setUnklar(await a.json());
    } catch { /* Startseite bleibt nutzbar; der naechste Abgleich versucht es erneut. */ }
  }, []);
  useEffect(() => { void laden(); const timer = setInterval(laden, 30_000); return () => clearInterval(timer); }, [laden]);

  const setze = async (aktiv: boolean) => {
    let grund = "";
    if (aktiv) {
      const eingabe = window.prompt(t("Stop actions that have external effects and pause autonomous runs. You can enter a reason below."), "");
      if (eingabe === null) return;
      grund = eingabe;
    }
    setBusy(true); setFehler("");
    try {
      const r = await fetch(`${BASE}/api/lukas/notstopp`, { method: "POST", headers: kopf(true), body: JSON.stringify({ aktiv, grund }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || t("Could not save the change."));
      setStand(data);
    } catch (err) { setFehler(err instanceof Error ? apiMessage(err.message, t) : t("Could not save the change.")); }
    finally { setBusy(false); }
  };

  const klaere = async (id: number) => {
    setFehler("");
    try {
      const r = await fetch(`${BASE}/api/lukas/aktionen/${id}/geklaert`, { method: "POST", headers: kopf() });
      if (!r.ok) throw new Error();
      setUnklar(u => u.filter(a => a.id !== id));
    } catch { setFehler(t("Could not save the review.")); }
  };

  if (!stand) return null;
  return (
    <div className={"notstopp" + (stand.aktiv ? " is-aktiv" : "")} role={stand.aktiv ? "alert" : undefined}>
      {stand.aktiv ? (
        <div className="notstopp-zeile">
          <OctagonX size={18} aria-hidden="true" />
          <p><strong>{t("Emergency stop is active.")}</strong> {t("Lukas blocks actions with external effects and does not start autonomous work.")}{stand.grund && <> {t("Reason")} · {stand.grund}</>}</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setze(false)}><Play size={14} aria-hidden="true" /> {t("Release stop")}</Button>
        </div>
      ) : (
        <div className="notstopp-zeile">
          {stand.startsperre && <p className="notstopp-hinweis">{t("Autonomous work is blocked")} · {stand.startsperre}</p>}
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => setze(true)} aria-label={t("Emergency stop for actions and autonomous work")}>
            <OctagonX size={14} aria-hidden="true" /> {t("Emergency stop")}
          </Button>
        </div>
      )}
      {unklar.length > 0 && (
        <ul className="notstopp-unklar" aria-label={t("Actions with an uncertain outcome")}>
          {unklar.map(a => (
            <li key={a.id}>
              <CircleHelp size={15} aria-hidden="true" />
              <span><strong>{a.werkzeug}</strong> · {t("Outcome uncertain.")} {a.ergebnis.slice(0, 160)}</span>
              <Button size="sm" variant="ghost" onClick={() => klaere(a.id)}>{t("Reviewed")}</Button>
            </li>
          ))}
        </ul>
      )}
      {fehler && <p className="notstopp-hinweis" role="status">{t(fehler)}</p>}
    </div>
  );
}
