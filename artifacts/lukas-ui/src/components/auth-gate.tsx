// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { LanguageSelect } from "./language-select";
import { useT } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LukasStage } from "@/components/lukas-stage";
import { MorphButton } from "@/components/morph-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Eye, EyeOff } from "lucide-react";

const STORAGE_KEY = "lukas_token";

async function verifyToken(token: string | null): Promise<boolean> {
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
  try {
    const res = await fetch("/api/lukas/status", { headers });
    return res.ok;
  } catch {
    throw new Error("network");
  }
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [status, setStatus] = useState<"checking" | "ok" | "login">("checking");
  const [tokenInput, setTokenInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reveal, setReveal] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    verifyToken(stored)
      .then((ok) => setStatus(ok ? "ok" : "login"))
      .catch(() => setStatus("login"));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const ok = await verifyToken(tokenInput.trim());
      if (ok) {
        localStorage.setItem(STORAGE_KEY, tokenInput.trim());
        setStatus("ok");
      } else {
        setError("Falscher Zugangscode. Tipp: Klick auf das Auge-Symbol, um zu sehen, was du eingetippt hast — oft schleicht sich beim Kopieren ein Leerzeichen ein, oder es wurde versehentlich der ELEVENLABS_LLM_TOKEN statt LUKAS_API_TOKEN eingetragen.");
      }
    } catch {
      setError("Verbindung zu Lukas fehlgeschlagen — kurz nochmal versuchen.");
    } finally {
      setSubmitting(false);
    }
  }

  if (status === "checking") {
    return (
      <div className="seite-laedt" aria-label={t("Loading")} />
    );
  }

  if (status === "login") {
    // He closes his eyes while a hidden code is typed.
    const expression = error ? "sad" : tokenInput ? (reveal ? "curious" : "sleepy") : "happy";
    return (
      <div className="anmeldung">
        <LukasStage place="side" mood={submitting ? "thinking" : "idle"} expression={expression} />
        <main className="anmeldung-form">
          <div>
            <h1>{t("Sign in to Lukas")}</h1>
            <p>{t("Enter your access code to continue")}</p>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="relative">
                <Input
                  type={reveal ? "text" : "password"}
                  autoFocus
                  placeholder={t("Access code")}
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="pr-10"
                  data-testid="input-access-token"
                />
                <button
                  type="button"
                  onClick={() => setReveal((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={reveal ? t("Hide access code") : t("Show access code")}
                  data-testid="button-toggle-reveal-token"
                >
                  {reveal ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {tokenInput && (
                <p className="text-xs text-muted-foreground">{tokenInput.length} {t("characters entered")}</p>
              )}
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{t(error)}</AlertDescription>
                </Alert>
              )}
              <MorphButton type="submit" auge gross className="anmeldung-knopf" zustand={submitting ? "laedt" : "bereit"} disabled={!tokenInput.trim()} laedtText={t("Checking…")} inhaltKey="anmelden">
                {t("Sign in")}
              </MorphButton>
            </form>
          </div>
          <LanguageSelect />
        </main>
      </div>
    );
  }

  return <>{children}</>;
}
