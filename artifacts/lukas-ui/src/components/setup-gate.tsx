// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type EinrichtungsStand } from "@/lib/lukas-api";

const Einrichtung = lazy(() => import("@/pages/setup-wizard"));
const Uebergabe = lazy(() => import("@/components/handover").then((m) => ({ default: m.Uebergabe })));

type EinrichtungsKontext = { stand: EinrichtungsStand | null; neuLaden: () => Promise<void>; oeffnen: () => void };
const Kontext = createContext<EinrichtungsKontext>({ stand: null, neuLaden: async () => {}, oeffnen: () => {} });
export const useEinrichtung = () => useContext(Kontext);

/*
 * If the stand cannot be loaded (server older, short offline), it continues without an assistant –
 * no one should stand in front of an empty page just because a query fails.
 */
export function EinrichtungsGate({ children }: { children: ReactNode }) {
  const t = useT();
  const [stand, setStand] = useState<EinrichtungsStand | null>(null);
  const [geprueft, setGeprueft] = useState(false);
  const [offen, setOffen] = useState(false);
  // After completion: Dashboard already renders (loads in the background), the handover is above it.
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

  if (!geprueft) return <div className="seite-laedt" aria-label={t("Loading")} />;

  return (
    <Kontext.Provider value={{ stand, neuLaden, oeffnen: () => setOffen(true) }}>
      {offen && stand ? (
        <Suspense fallback={<div className="seite-laedt" aria-label={t("Loading")} />}>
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
