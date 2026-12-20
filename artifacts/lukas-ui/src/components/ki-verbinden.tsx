// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { ExternalLink, HardDrive, KeyRound, LogIn, Plug, RefreshCw, Search, ShieldCheck, Unplug } from "lucide-react";
import { Input } from "@/components/ui/input";
import { KiLogo } from "@/components/ki-logo";
import { MorphKnopf, type KnopfZustand } from "@/components/morph-knopf";
import { api } from "@/lib/lukas-api";
import { useSprache } from "@/lib/i18n";

/*
 * Connect AI — three ways, as with Hermes Agent, only without terminal: login — OpenRouter account
 * (OAuth), one click, all major models key — OpenAI, Anthropic, Google, OpenRouter or an
 * OpenAI-compatible provider (xAI, DeepSeek, Mistral ...) Local — Ollama, LM Studio & Co. are
 * automatically searched for each key is checked before being saved with the provider. The server
 * never shows more than the last four characters.
 */
export type Zugang = {
  id: "openai" | "anthropic" | "google" | "openrouter" | "endpunkt";
  name: string; verbunden: boolean; quelle: "hoster" | "dashboard" | null;
  art?: "schluessel" | "anmeldung" | "lokal"; hinweis?: string; basisUrl?: string | null; schluesselUrl: string;
};
type Vorlage = { id: string; name: string; basisUrl: string; schluessel: boolean; lokal?: boolean; schluesselUrl?: string };
type Uebersicht = { zugaenge: Zugang[]; vorlagen: Vorlage[]; tresor: boolean; modelle?: number };
type Lokal = { id: string; name: string; basisUrl: string; modelle: string[] };

type Weg = "anmelden" | "schluessel" | "lokal";

const LOGO: Record<string, string> = { openai: "openai", anthropic: "claude", google: "gemini", openrouter: "openrouter", xai: "grok" };
const MUSTER: Record<string, RegExp> = { openai: /^sk-(?!ant-|or-)/, anthropic: /^sk-ant-/, google: /^AIza/, openrouter: /^sk-or-/ };
const NAMEN: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google", openrouter: "OpenRouter" };

/* - - - PKCE for OpenRouter registration - -- */
function zufall(laenge = 64): string {
  const z = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
  const b = crypto.getRandomValues(new Uint8Array(laenge));
  return Array.from(b, (x) => z[x % z.length]).join("");
}
async function challenge(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function rueckkehrUrl(): string {
  const basis = (import.meta.env.BASE_URL ?? "/").replace(/\/?$/, "/");
  return `${location.origin}${basis}oauth-rueckkehr.html`;
}

export function KiVerbinden({ onVerbunden, kompakt = false }: { onVerbunden?: (anzahl: number) => void; kompakt?: boolean }) {
  const { t } = useSprache();
  const [daten, setDaten] = useState<Uebersicht | null>(null);
  const [weg, setWeg] = useState<Weg>("anmelden");
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);

  const laden = useCallback(async () => {
    try { setDaten(await api<Uebersicht>("/lukas/ki/zugaenge")); }
    catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Error")); }
  }, [t]);
  useEffect(() => { void laden(); }, [laden]);

  const verbundene = (daten?.zugaenge ?? []).filter((z) => z.verbunden);
  useEffect(() => { onVerbunden?.(verbundene.length); }, [verbundene.length, onVerbunden]);

  const nachVerbinden = (d: Uebersicht, name: string) => {
    setDaten(d); setFehler(null);
    setMeldung(d.modelle ? t("{name} connected — {n} models available.", { name, n: d.modelle }) : t("{name} connected.", { name }));
  };

  /* --- OpenRouter registration: popup, otherwise forwarding --- */
  const [anmeldung, setAnmeldung] = useState<KnopfZustand>("bereit");
  const verifierRef = useRef<string | null>(null);
  const codeEinloesen = useCallback(async (code: string, verifier: string) => {
    setAnmeldung("laedt"); setFehler(null);
    try {
      nachVerbinden(await api<Uebersicht>("/lukas/ki/openrouter/code", { body: { code, verifier } }), "OpenRouter");
      setAnmeldung("ok");
    } catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Sign-in failed")); setAnmeldung("bereit"); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);
  useEffect(() => {
    const nachricht = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.data?.lukasOauth !== "openrouter" || !verifierRef.current) return;
      void codeEinloesen(String(e.data.code), verifierRef.current);
      verifierRef.current = null;
    };
    window.addEventListener("message", nachricht);
    // Return by forwarding (popup was blocked)
    const code = sessionStorage.getItem("lukas_oauth_code");
    const verifier = sessionStorage.getItem("lukas_oauth_verifier");
    if (code && verifier) {
      sessionStorage.removeItem("lukas_oauth_code"); sessionStorage.removeItem("lukas_oauth_verifier");
      void codeEinloesen(code, verifier);
    }
    return () => window.removeEventListener("message", nachricht);
  }, [codeEinloesen]);

  const anmelden = async () => {
    setFehler(null);
    const verifier = zufall();
    const url = `https://openrouter.ai/auth?${new URLSearchParams({ callback_url: rueckkehrUrl(), code_challenge: await challenge(verifier), code_challenge_method: "S256" })}`;
    verifierRef.current = verifier;
    const fenster = window.open(url, "lukas-openrouter", "popup,width=520,height=720");
    if (!fenster) {
      sessionStorage.setItem("lukas_oauth_verifier", verifier);
      sessionStorage.setItem("lukas_einrichtung_weiter", "ki");
      location.assign(url);
      return;
    }
    setAnmeldung("laedt");
    const blick = setInterval(() => { if (fenster.closed) { clearInterval(blick); setAnmeldung((z) => (z === "laedt" && verifierRef.current ? "bereit" : z)); } }, 600);
  };

  const trennen = async (z: Zugang) => {
    try { setDaten(await api<Uebersicht>(`/lukas/ki/zugaenge/${z.id}`, { method: "DELETE" })); setMeldung(null); }
    catch (e) { setFehler(e instanceof Error ? apiMessage(e.message, t) : t("Error")); }
  };

  const WEGE: Array<{ id: Weg; label: string; icon: typeof LogIn }> = [
    { id: "anmelden", label: t("Sign in"), icon: LogIn },
    { id: "schluessel", label: t("Own key"), icon: KeyRound },
    { id: "lokal", label: t("Local"), icon: HardDrive },
  ];

  return (
    <div className="kiv">
      <AnimatePresence initial={false}>
        {verbundene.length > 0 && (
          <motion.ul className="kiv-verbunden" layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
            {verbundene.map((z) => (
              <motion.li key={z.id} layout initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}>
                <span className="kiv-logo"><KiLogo id={LOGO[z.id] ?? "openrouter"} groesse={16} />{!LOGO[z.id] && <Plug size={14} />}</span>
                <span className="kiv-name">{z.name}</span>
                <span className="kiv-quelle">{z.quelle === "hoster" ? t("set by host") : z.art === "anmeldung" ? t("signed in") : z.art === "lokal" ? t("local") : z.hinweis}</span>
                {z.quelle === "dashboard" && (
                  <button type="button" className="kiv-trennen" onClick={() => void trennen(z)} aria-label={t("Disconnect {name}", { name: z.name })}><Unplug size={14} /></button>
                )}
              </motion.li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>

      <LayoutGroup id="kiv-wege">
        <div role="tablist" aria-label={t("How do you want to connect?")} className="kiv-wege">
          {WEGE.map((w) => (
            <button key={w.id} type="button" role="tab" aria-selected={weg === w.id} className={`kiv-weg ${weg === w.id ? "is-aktiv" : ""}`} onClick={() => { setWeg(w.id); setFehler(null); setMeldung(null); }}>
              {weg === w.id && <motion.span layoutId="kiv-weg-hg" className="kiv-weg-hg" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
              <span className="relative inline-flex items-center gap-1.5"><w.icon size={15} aria-hidden="true" />{w.label}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>

      <motion.div layout className="kiv-flaeche" transition={{ type: "spring", stiffness: 300, damping: 34 }}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={weg} role="tabpanel"
            initial={{ opacity: 0, y: 10, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, y: -10, filter: "blur(4px)" }}
            transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}>
            {weg === "anmelden" && (
              <div className="kiv-anmelden">
                <p className="kiv-text">{t("One account, all major models: GPT, Claude, Gemini, Grok, DeepSeek, Llama and more. You only pay for what you use and can revoke access any time in your OpenRouter account.")}</p>
                <MorphKnopf gross zustand={anmeldung} onClick={() => void anmelden()} laedtText={t("Waiting for sign-in …")} okText={t("Signed in")} inhaltKey="or">
                  <KiLogo id="openrouter" groesse={18} /> {t("Sign in with OpenRouter")}
                </MorphKnopf>
                {!kompakt && (
                  <p className="kiv-klein"><ShieldCheck size={13} aria-hidden="true" /> {t("Signing in with a ChatGPT or Claude subscription is deliberately not offered: those logins are only allowed in the providers' own apps and could put your account at risk. Use your own key instead.")}</p>
                )}
              </div>
            )}
            {weg === "schluessel" && <SchluesselEingabe vorlagen={daten?.vorlagen ?? []} zugaenge={daten?.zugaenge ?? []} tresor={daten?.tresor !== false} onFertig={nachVerbinden} onFehler={setFehler} />}
            {weg === "lokal" && <LokalSuche onFertig={nachVerbinden} onFehler={setFehler} />}
          </motion.div>
        </AnimatePresence>
      </motion.div>

      <AnimatePresence>
        {meldung && <motion.p key="m" role="status" className="ki-ok" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{meldung}</motion.p>}
        {fehler && <motion.p key="f" role="alert" className="ki-fehler" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{fehler}</motion.p>}
      </AnimatePresence>
    </div>
  );
}

function SchluesselEingabe({ vorlagen, zugaenge, tresor, onFertig, onFehler }: {
  vorlagen: Vorlage[]; zugaenge: Zugang[]; tresor: boolean;
  onFertig: (d: Uebersicht, name: string) => void; onFehler: (f: string | null) => void;
}) {
  const { t } = useSprache();
  const [wahl, setWahl] = useState<string>("openai");
  const [schluessel, setSchluessel] = useState("");
  const [zustand, setZustand] = useState<KnopfZustand>("bereit");
  const weitere = vorlagen.filter((v) => !v.lokal);
  const vorlage = weitere.find((v) => v.id === wahl);
  const hauptId = vorlage ? "endpunkt" : wahl;
  const hoster = zugaenge.find((z) => z.id === hauptId)?.quelle === "hoster";
  const link = vorlage?.schluesselUrl ?? zugaenge.find((z) => z.id === wahl)?.schluesselUrl;

  // Obviously reversed key: notice immediately, not only after sending.
  const verwechselt = useMemo(() => {
    const s = schluessel.trim();
    if (!s || vorlage) return null;
    const passt = MUSTER[wahl]?.test(s);
    const anderer = Object.entries(MUSTER).find(([id, re]) => id !== wahl && re.test(s))?.[0];
    return !passt && anderer ? NAMEN[anderer] : null;
  }, [schluessel, wahl, vorlage]);

  const verbinden = async () => {
    setZustand("laedt"); onFehler(null);
    try {
      const d = await api<Uebersicht>(`/lukas/ki/zugaenge/${hauptId}`, {
        method: "PUT", body: vorlage ? { schluessel, basisUrl: vorlage.basisUrl, bezeichnung: vorlage.name } : { schluessel },
      });
      setZustand("ok"); setSchluessel("");
      onFertig(d, vorlage?.name ?? NAMEN[wahl] ?? wahl);
      setTimeout(() => setZustand("bereit"), 2200);
    } catch (e) { onFehler(e instanceof Error ? apiMessage(e.message, t) : t("Check failed")); setZustand("bereit"); }
  };

  return (
    <div className="kiv-schluessel">
      <div className="kiv-anbieter" role="radiogroup" aria-label={t("Provider")}>
        {(["openai", "anthropic", "google", "openrouter"] as const).map((id) => (
          <button key={id} type="button" role="radio" aria-checked={wahl === id} className={`kiv-anbieter-knopf ${wahl === id ? "is-aktiv" : ""}`} onClick={() => setWahl(id)}>
            <KiLogo id={LOGO[id]} groesse={18} /> {NAMEN[id]}
          </button>
        ))}
        <select aria-label={t("More providers")} className={`kiv-anbieter-knopf kiv-weitere ${vorlage ? "is-aktiv" : ""}`} value={vorlage ? wahl : ""} onChange={(e) => e.target.value && setWahl(e.target.value)}>
          <option value="">{t("More …")}</option>
          {weitere.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </div>
      {hoster ? (
        <p className="kiv-text">{t("This provider is already configured by your host — nothing else to do.")}</p>
      ) : (
        <form className="kiv-feldzeile" onSubmit={(e) => { e.preventDefault(); if (schluessel.trim()) void verbinden(); }}>
          <Input type="password" autoComplete="off" spellCheck={false} placeholder={t("Paste key")} value={schluessel}
            onChange={(e) => setSchluessel(e.target.value)} aria-label={t("API key")} aria-invalid={!!verwechselt || undefined} />
          <MorphKnopf type="submit" zustand={zustand} disabled={!schluessel.trim() || !tresor} laedtText={t("Checking …")} okText={t("Connected")} inhaltKey="v">
            {t("Check & connect")}
          </MorphKnopf>
        </form>
      )}
      <AnimatePresence>
        {verwechselt && (
          <motion.p className="kiv-warnung" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
            {t("That looks like a {name} key.", { name: verwechselt })}
          </motion.p>
        )}
      </AnimatePresence>
      {!tresor && <p className="kiv-warnung">{t("To store keys, the server needs LUKAS_TRESOR_SCHLUESSEL (a long random passphrase). The desktop app takes care of this automatically.")}</p>}
      {link && !hoster && (
        <a className="kiv-link" href={link} target="_blank" rel="noopener noreferrer">{t("Get a key from {name}", { name: vorlage?.name ?? NAMEN[wahl] })} <ExternalLink size={13} /></a>
      )}
      <p className="kiv-klein"><ShieldCheck size={13} aria-hidden="true" /> {t("The key is checked with the provider before saving and stored encrypted only.")}</p>
    </div>
  );
}

function LokalSuche({ onFertig, onFehler }: { onFertig: (d: Uebersicht, name: string) => void; onFehler: (f: string | null) => void }) {
  const { t } = useSprache();
  const [gefunden, setGefunden] = useState<Lokal[] | null>(null);
  const [sucht, setSucht] = useState(false);
  const [url, setUrl] = useState("");
  const [zustand, setZustand] = useState<Record<string, KnopfZustand>>({});

  const suchen = useCallback(async () => {
    setSucht(true); onFehler(null);
    try { setGefunden((await api<{ gefunden: Lokal[] }>("/lukas/ki/lokal")).gefunden ?? []); }
    catch (e) { onFehler(e instanceof Error ? apiMessage(e.message, t) : t("Search failed")); setGefunden([]); }
    finally { setSucht(false); }
  }, [onFehler, t]);
  useEffect(() => { void suchen(); }, [suchen]);

  const verbinden = async (id: string, basisUrl: string, name: string) => {
    setZustand((z) => ({ ...z, [id]: "laedt" })); onFehler(null);
    try {
      const d = await api<Uebersicht>("/lukas/ki/zugaenge/endpunkt", { method: "PUT", body: { basisUrl, bezeichnung: name } });
      setZustand((z) => ({ ...z, [id]: "ok" }));
      onFertig(d, name);
    } catch (e) { onFehler(e instanceof Error ? apiMessage(e.message, t) : t("Connecting failed")); setZustand((z) => ({ ...z, [id]: "bereit" })); }
  };

  return (
    <div className="kiv-lokal">
      <div className="flex items-center justify-between gap-2">
        <p className="kiv-text">{t("Models running on your own computer — free and private.")}</p>
        <button type="button" className="kiv-neu" onClick={() => void suchen()} disabled={sucht} aria-label={t("Search again")}>
          <RefreshCw size={14} className={sucht ? "animate-spin" : ""} />
        </button>
      </div>
      <AnimatePresence mode="popLayout" initial={false}>
        {sucht && gefunden === null ? (
          <motion.p key="s" className="kiv-suche" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Search size={15} className="kiv-suche-lupe" aria-hidden="true" /> {t("Looking for Ollama, LM Studio, llama.cpp, vLLM, Jan …")}
          </motion.p>
        ) : gefunden && gefunden.length > 0 ? (
          <motion.ul key="g" className="kiv-gefunden" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {gefunden.map((g, i) => (
              <motion.li key={g.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
                <div className="min-w-0">
                  <p className="font-semibold">{g.name}</p>
                  <p className="kiv-modelle">{g.modelle.slice(0, 6).join(" · ") || t("no models loaded")}{g.modelle.length > 6 ? " …" : ""}</p>
                </div>
                <MorphKnopf zustand={zustand[g.id] ?? "bereit"} onClick={() => void verbinden(g.id, g.basisUrl, g.name)} laedtText="" okText={t("Connected")} inhaltKey={g.id}>{t("Connect")}</MorphKnopf>
              </motion.li>
            ))}
          </motion.ul>
        ) : (
          <motion.p key="n" className="kiv-text" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {t("Nothing found. If Lukas runs on a server (e.g. Railway), he can't see your computer — local models work with the desktop app or via your own address:")}
          </motion.p>
        )}
      </AnimatePresence>
      <form className="kiv-feldzeile" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void verbinden("eigen", url.trim(), t("Custom endpoint")); }}>
        <Input placeholder="http://127.0.0.1:11434/v1" value={url} onChange={(e) => setUrl(e.target.value)} aria-label={t("Endpoint address")} inputMode="url" />
        <MorphKnopf variante="umriss" type="submit" zustand={zustand.eigen ?? "bereit"} disabled={!url.trim()} laedtText="" okText={t("Connected")} inhaltKey="e">{t("Connect")}</MorphKnopf>
      </form>
    </div>
  );
}
