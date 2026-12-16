// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type EinrichtungsStand } from "@/lib/lukas-api";

const Einrichtung = lazy(() => import("@/pages/einrichtung"));

type EinrichtungsKontext = { stand: EinrichtungsStand | null; neuLaden: () => Promise<void>; oeffnen: () => void };
const Kontext = createContext<EinrichtungsKontext>({ stand: null, neuLaden: async () => {}, oeffnen: () => {} });
export const useEinrichtung = () => useContext(Kontext);

/*
 * Zeigt beim ersten Start den Einrichtungsassistenten statt der App.
 *
 * Kann der Stand nicht geladen werden (Server aelter, kurz offline), geht es
 * ohne Assistent weiter — niemand soll vor einer leeren Seite stehen, nur weil
 * eine Abfrage scheitert.
 */
export function EinrichtungsGate({ children }: { children: ReactNode }) {
  const [stand, setStand] = useState<EinrichtungsStand | null>(null);
  const [geprueft, setGeprueft] = useState(false);
  const [offen, setOffen] = useState(false);

  const neuLaden = useCallback(async () => {
    try {
      const s = await api<EinrichtungsStand>("/lukas/einrichtung");
      setStand(s);
      setOffen(s?.eingerichtet === false);
    } catch {
      setOffen(false);
    } finally {
      setGeprueft(true);
    }
  }, []);

  useEffect(() => { void neuLaden(); }, [neuLaden]);

  if (!geprueft) return <div className="seite-laedt" aria-label="Lädt" />;

  return (
    <Kontext.Provider value={{ stand, neuLaden, oeffnen: () => setOffen(true) }}>
      {offen && stand ? (
        <Suspense fallback={<div className="seite-laedt" aria-label="Lädt" />}>
          <Einrichtung stand={stand} onFertig={() => { setOffen(false); void neuLaden(); }} />
        </Suspense>
      ) : children}
    </Kontext.Provider>
  );
}
