// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useT } from "@/lib/i18n";
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { applyAccent } from "@/lib/accent";
import { api, type SetupStatus } from "@/lib/lukas-api";

const Setup = lazy(() => import("@/pages/setup-wizard"));
const Handover = lazy(() => import("@/components/handover").then((m) => ({ default: m.Handover })));

type SetupContext = { stand: SetupStatus | null; neuLaden: () => Promise<void>; oeffnen: () => void };
const Context = createContext<SetupContext>({ stand: null, neuLaden: async () => {}, oeffnen: () => {} });
export const useSetup = () => useContext(Context);

/*
 * If the stand cannot be loaded (server older, short offline), it continues without an assistant –
 * no one should stand in front of an empty page just because a query fails.
 */
export function SetupGate({ children }: { children: ReactNode }) {
  const t = useT();
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState(false);
  // After completion: Dashboard already renders (loads in the background), the handover is above it.
  const [handover, setHandover] = useState<{ vorname: string } | null>(null);

  const newLoad = useCallback(async () => {
    try {
      const s = await api<SetupStatus>("/lukas/einrichtung");
      setSetupStatus(s);
      // Chosen on another device. An older server does not know it.
      if (s?.farbe) applyAccent(s.farbe);
      setPending(s?.eingerichtet === false);
    } catch {
      setPending(false);
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => { void newLoad(); }, [newLoad]);

  // The handover starts on the same stage. Load it early, so nothing flashes in between.
  useEffect(() => { if (pending) void import("@/components/handover"); }, [pending]);

  if (!checked) return <div className="seite-laedt" aria-label={t("Loading")} />;

  return (
    <Context.Provider value={{ stand: setupStatus, neuLaden: newLoad, oeffnen: () => setPending(true) }}>
      {pending && setupStatus ? (
        <Suspense fallback={<div className="seite-laedt" aria-label={t("Loading")} />}>
          <Setup stand={setupStatus} onFertig={(info) => { setHandover({ vorname: info?.vorname ?? "" }); setPending(false); void newLoad(); }} />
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
