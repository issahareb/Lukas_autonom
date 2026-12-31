// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import ChatGPTPlan from "./pages/chatgpt";
import Desktop from "./pages/desktop";
import { Suspense, lazy, useEffect } from "react";
import { ThemeProvider } from "next-themes";
import { MotionConfig } from "framer-motion";
import { LanguageProvider, useT } from "@/lib/i18n";
import { registerPreloader, useTransitionLocation } from "@/lib/transition";
import { Redirect, Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Layout } from "@/components/layout";
import { AuthGate } from "@/components/auth-gate";
import { SetupGate } from "@/components/setup-gate";
import NotFound from "@/pages/not-found";

import Dashboard from "@/pages/dashboard";
const Plugins = lazy(() => import("@/pages/plugins"));
const Chat = lazy(() => import("@/pages/chat"));
import Memory from "@/pages/memory";
import Goals from "@/pages/goals";
import Agents from "@/pages/agents";
import Diary from "@/pages/diary";
import Development from "@/pages/development";
import Studio from "@/pages/studio";
import Diagnostics from "@/pages/diagnostics";
import Approvals from "@/pages/approvals";
import Proposals from "@/pages/proposals";
import Notifications from "@/pages/notifications";
import Metrics from "@/pages/metrics";
import Websites from "@/pages/websites";
import Wallet from "@/pages/wallet";
import Skills from "@/pages/skills";
import CompanyKnowledge from "@/pages/company-knowledge";
import Settings from "@/pages/settings";
/*
 * The 3D view comes with 3.js — half a megabyte that no one who just wants to chat should load, so
 * only when the tab opens.
 */
const loadBrain = () => import("@/pages/brain");
const Brain = lazy(loadBrain);
import Mcp from "@/pages/mcp";
import Phone from "@/pages/phone";
const loadChat = () => import("@/pages/chat");
const loadCallEnquiries = () => import("@/pages/call-enquiries");
const CallEnquiries = lazy(loadCallEnquiries);

/*
 * A page change is a morph: the browser holds the old image until the new page is ready. A reloaded
 * page would show "loads..." and tear the transition — so the parts come in front when idle.
 */
function usePreload() {
  useEffect(() => {
    const los = () => { void loadChat(); void loadCallEnquiries(); void loadBrain(); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(los);
    else setTimeout(los, 1500);
  }, []);
}

const BASIS = import.meta.env.BASE_URL.replace(/\/$/, "");
registerPreloader(`${BASIS}/chat`, loadChat);
registerPreloader(`${BASIS}/telefonanfragen`, loadCallEnquiries);
registerPreloader(`${BASIS}/gehirn`, loadBrain);

const queryClient = new QueryClient();

function Router() {
  const t = useT();
  usePreload();
  return (
    <Layout>
      <Suspense
        fallback={<div className="seite-laedt" aria-label={t("Loading")} />}
      >
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/chatgpt" component={ChatGPTPlan} />
        <Route path="/desktop" component={Desktop} />
        <Route path="/chat" component={Chat} />
        <Route path="/memory" component={Memory} />
        <Route path="/gehirn" component={Brain} />
        <Route path="/goals" component={Goals} />
        <Route path="/agents" component={Agents} />
        <Route path="/diary" component={Diary} />
        <Route path="/studio" component={Studio} />
        <Route path="/development" component={Development} />
        <Route path="/approvals" component={Approvals} />
        <Route path="/meldungen" component={Notifications} />
        <Route path="/proposals" component={Proposals} />
        <Route path="/plugins" component={Plugins} />
        <Route path="/mcp" component={Mcp} />
        <Route path="/telefon" component={Phone} />
        <Route path="/telefonanfragen" component={CallEnquiries} />
        <Route path="/kennzahlen" component={Metrics} />
        <Route path="/websites" component={Websites} />
        <Route path="/wallet" component={Wallet} />
        <Route path="/zugaenge"><Redirect to="/wallet" replace /></Route>
        <Route path="/skills" component={Skills} />
        <Route path="/firmenwissen" component={CompanyKnowledge} />
        <Route path="/einstellungen" component={Settings} />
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
    <LanguageProvider>
    <AuthGate>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <SetupGate>
            <WouterRouter hook={useTransitionLocation} base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
              <Router />
            </WouterRouter>
          </SetupGate>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </AuthGate>
    </LanguageProvider>
    </MotionConfig>
    </ThemeProvider>
  );
}

export default App;
