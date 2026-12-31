// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense, lazy, useEffect, type ComponentType } from "react";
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

/*
 * Only the start page comes with the app. Every other page is loaded when somebody goes there, or
 * before that in a quiet moment: a page change is a morph, and a page that still says "loads..."
 * would tear it.
 */
const PAGES: Record<string, () => Promise<{ default: ComponentType }>> = {
  "/chat": () => import("@/pages/chat"),
  "/chatgpt": () => import("@/pages/chatgpt"),
  "/desktop": () => import("@/pages/desktop"),
  "/memory": () => import("@/pages/memory"),
  "/goals": () => import("@/pages/goals"),
  "/agents": () => import("@/pages/agents"),
  "/diary": () => import("@/pages/diary"),
  "/studio": () => import("@/pages/studio"),
  "/development": () => import("@/pages/development"),
  "/approvals": () => import("@/pages/approvals"),
  "/meldungen": () => import("@/pages/notifications"),
  "/proposals": () => import("@/pages/proposals"),
  "/plugins": () => import("@/pages/plugins"),
  "/mcp": () => import("@/pages/mcp"),
  "/telefon": () => import("@/pages/phone"),
  "/telefonanfragen": () => import("@/pages/call-enquiries"),
  "/kennzahlen": () => import("@/pages/metrics"),
  "/websites": () => import("@/pages/websites"),
  "/wallet": () => import("@/pages/wallet"),
  "/skills": () => import("@/pages/skills"),
  "/firmenwissen": () => import("@/pages/company-knowledge"),
  "/einstellungen": () => import("@/pages/settings"),
  "/diagnostics": () => import("@/pages/diagnostics"),
  // Last, because it brings half a megabyte of 3D with it.
  "/gehirn": () => import("@/pages/brain"),
};
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const pages = Object.entries(PAGES).map(([path, load]) => {
  registerPreloader(`${BASE}${path}`, load);
  return { path, load, Page: lazy(load) };
});

function usePreload() {
  useEffect(() => {
    let gone = false;
    // One after the other, so that they never stand in the way of what somebody is doing.
    const start = async () => { for (const { load } of pages) { if (gone) return; await load().catch(() => {}); } };
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(() => void start());
    else setTimeout(() => void start(), 1500);
    return () => { gone = true; };
  }, []);
}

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
        {pages.map(({ path, Page }) => <Route key={path} path={path} component={Page} />)}
        <Route path="/zugaenge"><Redirect to="/wallet" replace /></Route>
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
