// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense, lazy, useEffect } from "react";
import { ThemeProvider } from "next-themes";
import { MotionConfig } from "framer-motion";
import { SprachProvider, useT } from "@/lib/i18n";
import { registriereVorlader, useUebergangsOrt } from "@/lib/uebergang";
import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Layout } from "@/components/layout";
import { AuthGate } from "@/components/auth-gate";
import { EinrichtungsGate } from "@/components/einrichtungs-gate";
import NotFound from "@/pages/not-found";

import Dashboard from "@/pages/dashboard";
const Chat = lazy(() => import("@/pages/chat"));
import Memory from "@/pages/memory";
import Goals from "@/pages/goals";
import Diary from "@/pages/diary";
import Development from "@/pages/development";
import Studio from "@/pages/studio";
import Diagnostics from "@/pages/diagnostics";
import Approvals from "@/pages/approvals";
import Proposals from "@/pages/proposals";
import Meldungen from "@/pages/meldungen";
import Kennzahlen from "@/pages/kennzahlen";
import Zugaenge from "@/pages/zugaenge";
import Skills from "@/pages/skills";
import Firmenwissen from "@/pages/firmenwissen";
import Einstellungen from "@/pages/einstellungen";
/*
 * Die 3D-Ansicht bringt three.js mit — eine halbe Megabyte, die niemand
 * laden soll, der nur in den Chat will. Deshalb erst beim Öffnen des Tabs.
 */
const ladeGehirn = () => import("@/pages/gehirn");
const Gehirn = lazy(ladeGehirn);
import Mcp from "@/pages/mcp";
import Telefon from "@/pages/telefon";
const ladeChat = () => import("@/pages/chat");
const ladeTelefonanfragen = () => import("@/pages/telefonanfragen");
const Telefonanfragen = lazy(ladeTelefonanfragen);

/*
 * Ein Seitenwechsel ist ein Morph: der Browser hält das alte Bild, bis die
 * neue Seite steht. Eine nachgeladene Seite würde dabei kurz "Lädt…" zeigen
 * und den Übergang zerreißen — deshalb kommen die Teile im Leerlauf vorab.
 */
function useVorladen() {
  useEffect(() => {
    const los = () => { void ladeChat(); void ladeTelefonanfragen(); void ladeGehirn(); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(los);
    else setTimeout(los, 1500);
  }, []);
}

const BASIS = import.meta.env.BASE_URL.replace(/\/$/, "");
registriereVorlader(`${BASIS}/chat`, ladeChat);
registriereVorlader(`${BASIS}/telefonanfragen`, ladeTelefonanfragen);
registriereVorlader(`${BASIS}/gehirn`, ladeGehirn);

const queryClient = new QueryClient();

function Router() {
  const t = useT();
  useVorladen();
  return (
    <Layout>
      <Suspense
        fallback={<div className="seite-laedt" aria-label={t("Lädt")} />}
      >
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/chat" component={Chat} />
        <Route path="/memory" component={Memory} />
        <Route path="/gehirn" component={Gehirn} />
        <Route path="/goals" component={Goals} />
        <Route path="/diary" component={Diary} />
        <Route path="/studio" component={Studio} />
        <Route path="/development" component={Development} />
        <Route path="/approvals" component={Approvals} />
        <Route path="/meldungen" component={Meldungen} />
        <Route path="/proposals" component={Proposals} />
        <Route path="/mcp" component={Mcp} />
        <Route path="/telefon" component={Telefon} />
        <Route path="/telefonanfragen" component={Telefonanfragen} />
        <Route path="/kennzahlen" component={Kennzahlen} />
        <Route path="/zugaenge" component={Zugaenge} />
        <Route path="/skills" component={Skills} />
        <Route path="/firmenwissen" component={Firmenwissen} />
        <Route path="/einstellungen" component={Einstellungen} />
        <Route path="/diagnostics" component={Diagnostics} />
        <Route component={NotFound} />
      </Switch>
      </Suspense>
    </Layout>
  );
}

function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem storageKey="lukas_design" disableTransitionOnChange>
    <MotionConfig reducedMotion="user">
    <SprachProvider>
    <AuthGate>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <EinrichtungsGate>
            <WouterRouter hook={useUebergangsOrt} base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
              <Router />
            </WouterRouter>
          </EinrichtungsGate>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </AuthGate>
    </SprachProvider>
    </MotionConfig>
    </ThemeProvider>
  );
}

export default App;
