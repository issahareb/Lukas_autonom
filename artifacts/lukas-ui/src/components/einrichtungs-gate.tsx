// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type EinrichtungsStand } from "@/lib/lukas-api";

const Einrichtung = lazy(() => import("@/pages/einrichtung"));
const Uebergabe = lazy(() => import("@/components/uebergabe").then((m) => ({ default: m.Uebergabe })));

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
  const t = useT();
  const [stand, setStand] = useState<EinrichtungsStand | null>(null);
  const [geprueft, setGeprueft] = useState(false);
  const [offen, setOffen] = useState(false);
  // Nach dem Abschluss: Dashboard rendert schon (laedt im Hintergrund), die Uebergabe liegt darueber.
  const [uebergabe, setUebergabe] = useState<{ vorname: string } | null>(null);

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

  if (!geprueft) return <div className="seite-laedt" aria-label={t("Lädt")} />;

  return (
    <Kontext.Provider value={{ stand, neuLaden, oeffnen: () => setOffen(true) }}>
      {offen && stand ? (
        <Suspense fallback={<div className="seite-laedt" aria-label={t("Lädt")} />}>
          <Einrichtung stand={stand} onFertig={(info) => { setUebergabe({ vorname: info?.vorname ?? "" }); setOffen(false); void neuLaden(); }} />
        </Suspense>
      ) : (
        <>
          {children}
          {uebergabe && (
            <Suspense fallback={null}>
              <Uebergabe vorname={uebergabe.vorname} onEnde={() => setUebergabe(null)} />
            </Suspense>
          )}
        </>
      )}
    </Kontext.Provider>
  );
}
