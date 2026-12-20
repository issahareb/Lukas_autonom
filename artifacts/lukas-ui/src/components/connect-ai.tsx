// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { ExternalLink, HardDrive, KeyRound, LogIn, Plug, RefreshCw, Search, ShieldCheck, Unplug } from "lucide-react";
import { Input } from "@/components/ui/input";
import { KiLogo as AiLogo } from "@/components/ai-logo";
import { MorphKnopf, type KnopfZustand as KnopfState } from "@/components/morph-button";
import { api } from "@/lib/lukas-api";
import { useSprache as useLanguage } from "@/lib/i18n";

/*
 * Connect AI — three ways, as with Hermes Agent, only without terminal: login — OpenRouter account
 * (OAuth), one click, all major models key — OpenAI, Anthropic, Google, OpenRouter or an
 * OpenAI-compatible provider (xAI, DeepSeek, Mistral ...) Local — Ollama, LM Studio & Co. are
 * automatically searched for each key is checked before being saved with the provider. The server
 * never shows more than the last four characters.
 */
type Access = {
  id: "openai" | "anthropic" | "google" | "openrouter" | "endpunkt";
  name: string; verbunden: boolean; quelle: "hoster" | "dashboard" | null;
  art?: "schluessel" | "anmeldung" | "lokal"; hinweis?: string; basisUrl?: string | null; schluesselUrl: string;
};
type Vorlage = { id: string; name: string; basisUrl: string; schluessel: boolean; lokal?: boolean; schluesselUrl?: string };
type Overview = { zugaenge: Access[]; vorlagen: Vorlage[]; tresor: boolean; modelle?: number };
type Local = { id: string; name: string; basisUrl: string; modelle: string[] };

type Away = "anmelden" | "schluessel" | "lokal";

const LOGO: Record<string, string> = { openai: "openai", anthropic: "claude", google: "gemini", openrouter: "openrouter", xai: "grok" };
const MUSTER: Record<string, RegExp> = { openai: /^sk-(?!ant-|or-)/, anthropic: /^sk-ant-/, google: /^AIza/, openrouter: /^sk-or-/ };
const NAMES: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google", openrouter: "OpenRouter" };

/* - - - PKCE for OpenRouter registration - -- */
function random(lengthValue = 64): string {
  const z = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
  const b = crypto.getRandomValues(new Uint8Array(lengthValue));
  return Array.from(b, (x) => z[x % z.length]).join("");
}
async function challenge(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function returnPathUrl(): string {
  const basis = (import.meta.env.BASE_URL ?? "/").replace(/\/?$/, "/");
  return `${location.origin}${basis}oauth-return.html`;
}

function AiConnect({ onVerbunden: onConnected, kompakt: compact = false }: { onVerbunden?: (count: number) => void; kompakt?: boolean }) {
  const { t } = useLanguage();
  const [dataValue, setData] = useState<Overview | null>(null);
  const [away, setAway] = useState<Away>("anmelden");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await api<Overview>("/lukas/ki/zugaenge")); }
    catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Error")); }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  const connected = (dataValue?.zugaenge ?? []).filter((z) => z.verbunden);
  useEffect(() => { onConnected?.(connected.length); }, [connected.length, onConnected]);

  const afterConnect = (d: Overview, name: string) => {
    setData(d); setError(null);
    setNotice(d.modelle ? t("{name} connected — {n} models available.", { name, n: d.modelle }) : t("{name} connected.", { name }));
  };

  /* --- OpenRouter registration: popup, otherwise forwarding --- */
  const [login, setLogin] = useState<KnopfState>("bereit");
  const verifierRef = useRef<string | null>(null);
  const codeRedeem = useCallback(async (code: string, verifier: string) => {
    setLogin("laedt"); setError(null);
    try {
      afterConnect(await api<Overview>("/lukas/ki/openrouter/code", { body: { code, verifier } }), "OpenRouter");
      setLogin("ok");
    } catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Sign-in failed")); setLogin("bereit"); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);
  useEffect(() => {
    const messageValue = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.data?.lukasOauth !== "openrouter" || !verifierRef.current) return;
      void codeRedeem(String(e.data.code), verifierRef.current);
      verifierRef.current = null;
    };
    window.addEventListener("message", messageValue);
    // Return by forwarding (popup was blocked)
    const code = sessionStorage.getItem("lukas_oauth_code");
    const verifier = sessionStorage.getItem("lukas_oauth_verifier");
    if (code && verifier) {
      sessionStorage.removeItem("lukas_oauth_code"); sessionStorage.removeItem("lukas_oauth_verifier");
      void codeRedeem(code, verifier);
    }
    return () => window.removeEventListener("message", messageValue);
  }, [codeRedeem]);

  const loginValue = async () => {
    setError(null);
    const verifier = random();
    const url = `https://openrouter.ai/auth?${new URLSearchParams({ callback_url: returnPathUrl(), code_challenge: await challenge(verifier), code_challenge_method: "S256" })}`;
    verifierRef.current = verifier;
    const windowValue = window.open(url, "lukas-openrouter", "popup,width=520,height=720");
    if (!windowValue) {
      sessionStorage.setItem("lukas_oauth_verifier", verifier);
      sessionStorage.setItem("lukas_einrichtung_weiter", "ki");
      location.assign(url);
      return;
    }
    setLogin("laedt");
    const view = setInterval(() => { if (windowValue.closed) { clearInterval(view); setLogin((z) => (z === "laedt" && verifierRef.current ? "bereit" : z)); } }, 600);
  };

  const disconnect = async (z: Access) => {
    try { setData(await api<Overview>(`/lukas/ki/zugaenge/${z.id}`, { method: "DELETE" })); setNotice(null); }
    catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Error")); }
  };

  const PATHS: Array<{ id: Away; label: string; icon: typeof LogIn }> = [
    { id: "anmelden", label: t("Sign in"), icon: LogIn },
    { id: "schluessel", label: t("Own key"), icon: KeyRound },
    { id: "lokal", label: t("Local"), icon: HardDrive },
  ];

  return (
    <div className="kiv">
      <AnimatePresence initial={false}>
        {connected.length > 0 && (
          <motion.ul className="kiv-verbunden" layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
            {connected.map((z) => (
              <motion.li key={z.id} layout initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}>
                <span className="kiv-logo"><AiLogo id={LOGO[z.id] ?? "openrouter"} groesse={16} />{!LOGO[z.id] && <Plug size={14} />}</span>
                <span className="kiv-name">{z.name}</span>
                <span className="kiv-quelle">{z.quelle === "hoster" ? t("set by host") : z.art === "anmeldung" ? t("signed in") : z.art === "lokal" ? t("local") : z.hinweis}</span>
                {z.quelle === "dashboard" && (
                  <button type="button" className="kiv-trennen" onClick={() => void disconnect(z)} aria-label={t("Disconnect {name}", { name: z.name })}><Unplug size={14} /></button>
                )}
              </motion.li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>

      <LayoutGroup id="kiv-wege">
        <div role="tablist" aria-label={t("How do you want to connect?")} className="kiv-wege">
          {PATHS.map((w) => (
            <button key={w.id} type="button" role="tab" aria-selected={away === w.id} className={`kiv-weg ${away === w.id ? "is-aktiv" : ""}`} onClick={() => { setAway(w.id); setError(null); setNotice(null); }}>
              {away === w.id && <motion.span layoutId="kiv-weg-hg" className="kiv-weg-hg" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
              <span className="relative inline-flex items-center gap-1.5"><w.icon size={15} aria-hidden="true" />{w.label}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>

      <motion.div layout className="kiv-flaeche" transition={{ type: "spring", stiffness: 300, damping: 34 }}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={away} role="tabpanel"
            initial={{ opacity: 0, y: 10, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, y: -10, filter: "blur(4px)" }}
            transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}>
            {away === "anmelden" && (
              <div className="kiv-anmelden">
                <p className="kiv-text">{t("One account, all major models: GPT, Claude, Gemini, Grok, DeepSeek, Llama and more. You only pay for what you use and can revoke access any time in your OpenRouter account.")}</p>
                <MorphKnopf gross zustand={login} onClick={() => void loginValue()} laedtText={t("Waiting for sign-in …")} okText={t("Signed in")} inhaltKey="or">
                  <AiLogo id="openrouter" groesse={18} /> {t("Sign in with OpenRouter")}
                </MorphKnopf>
                {!compact && (
                  <p className="kiv-klein"><ShieldCheck size={13} aria-hidden="true" /> {t("Signing in with a ChatGPT or Claude subscription is deliberately not offered: those logins are only allowed in the providers' own apps and could put your account at risk. Use your own key instead.")}</p>
                )}
              </div>
            )}
            {away === "schluessel" && <KeyInput vorlagen={dataValue?.vorlagen ?? []} zugaenge={dataValue?.zugaenge ?? []} tresor={dataValue?.tresor !== false} onFertig={afterConnect} onFehler={setError} />}
            {away === "lokal" && <LocalSearch onFertig={afterConnect} onFehler={setError} />}
          </motion.div>
        </AnimatePresence>
      </motion.div>

      <AnimatePresence>
        {notice && <motion.p key="m" role="status" className="ki-ok" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{notice}</motion.p>}
        {error && <motion.p key="f" role="alert" className="ki-fehler" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{error}</motion.p>}
      </AnimatePresence>
    </div>
  );
}

function KeyInput({ vorlagen: templates, zugaenge: credentials, tresor: vault, onFertig: onDone, onFehler: onError }: {
  vorlagen: Vorlage[]; zugaenge: Access[]; tresor: boolean;
  onFertig: (d: Overview, name: string) => void; onFehler: (f: string | null) => void;
}) {
  const { t } = useLanguage();
  const [choice, setChoice] = useState<string>("openai");
  const [keyValue, setKey] = useState("");
  const [state, setState] = useState<KnopfState>("bereit");
  const other = templates.filter((v) => !v.lokal);
  const vorlage = other.find((v) => v.id === choice);
  const mainId = vorlage ? "endpunkt" : choice;
  const hoster = credentials.find((z) => z.id === mainId)?.quelle === "hoster";
  const link = vorlage?.schluesselUrl ?? credentials.find((z) => z.id === choice)?.schluesselUrl;

  // Obviously reversed key: notice immediately, not only after sending.
  const confused = useMemo(() => {
    const s = keyValue.trim();
    if (!s || vorlage) return null;
    const matches = MUSTER[choice]?.test(s);
    const otherValue = Object.entries(MUSTER).find(([id, re]) => id !== choice && re.test(s))?.[0];
    return !matches && otherValue ? NAMES[otherValue] : null;
  }, [keyValue, choice, vorlage]);

  const connect = async () => {
    setState("laedt"); onError(null);
    try {
      const d = await api<Overview>(`/lukas/ki/zugaenge/${mainId}`, {
        method: "PUT", body: vorlage ? { schluessel: keyValue, basisUrl: vorlage.basisUrl, bezeichnung: vorlage.name } : { schluessel: keyValue },
      });
      setState("ok"); setKey("");
      onDone(d, vorlage?.name ?? NAMES[choice] ?? choice);
      setTimeout(() => setState("bereit"), 2200);
    } catch (e) { onError(e instanceof Error ? apiMessage(e.message, t) : t("Check failed")); setState("bereit"); }
  };

  return (
    <div className="kiv-schluessel">
      <div className="kiv-anbieter" role="radiogroup" aria-label={t("Provider")}>
        {(["openai", "anthropic", "google", "openrouter"] as const).map((id) => (
          <button key={id} type="button" role="radio" aria-checked={choice === id} className={`kiv-anbieter-knopf ${choice === id ? "is-aktiv" : ""}`} onClick={() => setChoice(id)}>
            <AiLogo id={LOGO[id]} groesse={18} /> {NAMES[id]}
          </button>
        ))}
        <select aria-label={t("More providers")} className={`kiv-anbieter-knopf kiv-weitere ${vorlage ? "is-aktiv" : ""}`} value={vorlage ? choice : ""} onChange={(e) => e.target.value && setChoice(e.target.value)}>
          <option value="">{t("More …")}</option>
          {other.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </div>
      {hoster ? (
        <p className="kiv-text">{t("This provider is already configured by your host — nothing else to do.")}</p>
      ) : (
        <form className="kiv-feldzeile" onSubmit={(e) => { e.preventDefault(); if (keyValue.trim()) void connect(); }}>
          <Input type="password" autoComplete="off" spellCheck={false} placeholder={t("Paste key")} value={keyValue}
            onChange={(e) => setKey(e.target.value)} aria-label={t("API key")} aria-invalid={!!confused || undefined} />
          <MorphKnopf type="submit" zustand={state} disabled={!keyValue.trim() || !vault} laedtText={t("Checking …")} okText={t("Connected")} inhaltKey="v">
            {t("Check & connect")}
          </MorphKnopf>
        </form>
      )}
      <AnimatePresence>
        {confused && (
          <motion.p className="kiv-warnung" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
            {t("That looks like a {name} key.", { name: confused })}
          </motion.p>
        )}
      </AnimatePresence>
      {!vault && <p className="kiv-warnung">{t("To store keys, the server needs LUKAS_TRESOR_SCHLUESSEL (a long random passphrase). The desktop app takes care of this automatically.")}</p>}
      {link && !hoster && (
        <a className="kiv-link" href={link} target="_blank" rel="noopener noreferrer">{t("Get a key from {name}", { name: vorlage?.name ?? NAMES[choice] })} <ExternalLink size={13} /></a>
      )}
      <p className="kiv-klein"><ShieldCheck size={13} aria-hidden="true" /> {t("The key is checked with the provider before saving and stored encrypted only.")}</p>
    </div>
  );
}

function LocalSearch({ onFertig: onDone, onFehler: onError }: { onFertig: (d: Overview, name: string) => void; onFehler: (f: string | null) => void }) {
  const { t } = useLanguage();
  const [found, setFound] = useState<Local[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [url, setUrl] = useState("");
  const [state, setState] = useState<Record<string, KnopfState>>({});

  const search = useCallback(async () => {
    setSearching(true); onError(null);
    try { setFound((await api<{ gefunden: Local[] }>("/lukas/ki/lokal")).gefunden ?? []); }
    catch (e) { onError(e instanceof Error ? apiMessage(e.message, t) : t("Search failed")); setFound([]); }
    finally { setSearching(false); }
  }, [onError, t]);
  useEffect(() => { void search(); }, [search]);

  const connect = async (id: string, basisUrl: string, name: string) => {
    setState((z) => ({ ...z, [id]: "laedt" })); onError(null);
    try {
      const d = await api<Overview>("/lukas/ki/zugaenge/endpunkt", { method: "PUT", body: { basisUrl, bezeichnung: name } });
      setState((z) => ({ ...z, [id]: "ok" }));
      onDone(d, name);
    } catch (e) { onError(e instanceof Error ? apiMessage(e.message, t) : t("Connecting failed")); setState((z) => ({ ...z, [id]: "bereit" })); }
  };

  return (
    <div className="kiv-lokal">
      <div className="flex items-center justify-between gap-2">
        <p className="kiv-text">{t("Models running on your own computer — free and private.")}</p>
        <button type="button" className="kiv-neu" onClick={() => void search()} disabled={searching} aria-label={t("Search again")}>
          <RefreshCw size={14} className={searching ? "animate-spin" : ""} />
        </button>
      </div>
      <AnimatePresence mode="popLayout" initial={false}>
        {searching && found === null ? (
          <motion.p key="s" className="kiv-suche" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Search size={15} className="kiv-suche-lupe" aria-hidden="true" /> {t("Looking for Ollama, LM Studio, llama.cpp, vLLM, Jan …")}
          </motion.p>
        ) : found && found.length > 0 ? (
          <motion.ul key="g" className="kiv-gefunden" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {found.map((g, i) => (
              <motion.li key={g.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
                <div className="min-w-0">
                  <p className="font-semibold">{g.name}</p>
                  <p className="kiv-modelle">{g.modelle.slice(0, 6).join(" · ") || t("no models loaded")}{g.modelle.length > 6 ? " …" : ""}</p>
                </div>
                <MorphKnopf zustand={state[g.id] ?? "bereit"} onClick={() => void connect(g.id, g.basisUrl, g.name)} laedtText="" okText={t("Connected")} inhaltKey={g.id}>{t("Connect")}</MorphKnopf>
              </motion.li>
            ))}
          </motion.ul>
        ) : (
          <motion.p key="n" className="kiv-text" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {t("Nothing found. If Lukas runs on a server (e.g. Railway), he can't see your computer — local models work with the desktop app or via your own address:")}
          </motion.p>
        )}
      </AnimatePresence>
      <form className="kiv-feldzeile" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void connect("eigen", url.trim(), t("Custom endpoint")); }}>
        <Input placeholder="http://127.0.0.1:11434/v1" value={url} onChange={(e) => setUrl(e.target.value)} aria-label={t("Endpoint address")} inputMode="url" />
        <MorphKnopf variante="umriss" type="submit" zustand={state.eigen ?? "bereit"} disabled={!url.trim()} laedtText="" okText={t("Connected")} inhaltKey="e">{t("Connect")}</MorphKnopf>
      </form>
    </div>
  );
}

// Preserve the existing module API for consumers.
export type { Access as Zugang };
export { AiConnect as KiVerbinden };
