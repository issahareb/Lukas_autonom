// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type EinrichtungsStand as SetupStand } from "@/lib/lukas-api";

const Setup = lazy(() => import("@/pages/setup-wizard"));
const Handover = lazy(() => import("@/components/handover").then((m) => ({ default: m.Uebergabe })));

type SetupContext = { stand: SetupStand | null; neuLaden: () => Promise<void>; oeffnen: () => void };
const Context = createContext<SetupContext>({ stand: null, neuLaden: async () => {}, oeffnen: () => {} });
const useSetup = () => useContext(Context);

/*
 * If the stand cannot be loaded (server older, short offline), it continues without an assistant –
 * no one should stand in front of an empty page just because a query fails.
 */
function SetupGate({ children }: { children: ReactNode }) {
  const t = useT();
  const [stand, setStand] = useState<SetupStand | null>(null);
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState(false);
  // After completion: Dashboard already renders (loads in the background), the handover is above it.
  const [handover, setHandover] = useState<{ vorname: string } | null>(null);

  const newLoad = useCallback(async () => {
    try {
      const s = await api<SetupStand>("/lukas/einrichtung");
      setStand(s);
      setPending(s?.eingerichtet === false);
    } catch {
      setPending(false);
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => { void newLoad(); }, [newLoad]);

  if (!checked) return <div className="seite-laedt" aria-label={t("Loading")} />;

  return (
    <Context.Provider value={{ stand, neuLaden: newLoad, oeffnen: () => setPending(true) }}>
      {pending && stand ? (
        <Suspense fallback={<div className="seite-laedt" aria-label={t("Loading")} />}>
          <Setup stand={stand} onFertig={(info) => { setHandover({ vorname: info?.vorname ?? "" }); setPending(false); void newLoad(); }} />
        </Suspense>
      ) : (
        <>
          {children}
          {handover && (
            <Suspense fallback={null}>
              <Handover vorname={handover.vorname} onEnde={() => setHandover(null)} />
            </Suspense>
          )}
        </>
      )}
    </Context.Provider>
  );
}

// Preserve the existing module API for consumers.
export { useSetup as useEinrichtung };
export { SetupGate as EinrichtungsGate };
