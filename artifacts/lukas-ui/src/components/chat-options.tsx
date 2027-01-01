// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Brain, Camera, Check, ChevronDown, ChevronRight, File as FileIcon, Globe, ImageIcon, Loader2, Plug, Plus, Search, Sparkles } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { GoogleSearch } from "@/components/google-search";
import { Switch } from "@/components/ui/switch";
import { AI_LOGO_PATHS, AiLogo } from "@/components/ai-logo";
import type { Provider } from "@/components/model-selection";
import { apiMessage } from "@/lib/api-message";
import { api } from "@/lib/lukas-api";
import { useT } from "@/lib/i18n";
import "./chat-options.css";

/*
 * Everything beside the text of a message: files, connected services, model and thinking depth.
 * "Auto" sends nothing special. Then Lukas picks both by task on the server.
 */
export const DEPTHS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Depth = (typeof DEPTHS)[number];
export type ChatChoice = { modell: string; denktiefe: Depth | "auto" };
/** What the last round really used. */
export type UsedModel = {
  modell: string; denktiefe: Depth | null;
  /** What the server calculated for the task. Missing when a person or a permission chose the model. */
  bedarf?: { art: string; stufe: string }; eigenerServer?: boolean;
};

const STORE = { modell: "lukas_chat_modell", denktiefe: "lukas_chat_denken" } as const;
const isDepth = (value: unknown): value is Depth => (DEPTHS as readonly unknown[]).includes(value);

export function readChoice(): ChatChoice {
  try {
    const model = localStorage.getItem(STORE.modell);
    const depth = localStorage.getItem(STORE.denktiefe);
    return { modell: model && /^(openai|anthropic|google|local):\S+$/.test(model) ? model : "auto", denktiefe: isDepth(depth) ? depth : "auto" };
  } catch { return { modell: "auto", denktiefe: "auto" }; }
}
function saveChoice(choice: ChatChoice) {
  try {
    for (const key of ["modell", "denktiefe"] as const) {
      if (choice[key] === "auto") localStorage.removeItem(STORE[key]); else localStorage.setItem(STORE[key], choice[key]);
    }
  } catch { /* The choice then lasts until the page closes. */ }
}
export function useChatChoice() {
  const [choice, setChoice] = useState(readChoice);
  const change = (next: ChatChoice) => { setChoice(next); saveChoice(next); };
  return [choice, change] as const;
}

export function useDepthText() {
  const t = useT();
  return (depth: Depth | "auto") => ({
    auto: { name: t("Auto"), hint: t("Lukas decides by task: brief for quick questions, deep for hard ones") },
    low: { name: t("Low #2"), hint: t("Fast and inexpensive") },
    medium: { name: t("Medium"), hint: t("Balanced for everyday work") },
    high: { name: t("High"), hint: t("For difficult tasks") },
    xhigh: { name: t("Very high"), hint: t("Takes noticeably longer and costs more") },
    max: { name: t("Maximum"), hint: t("The most thorough, slowest and most expensive") },
  })[depth];
}

/** Why this model: the kind of task and how much model it needs. */
function useDemandText() {
  const t = useT();
  return ({ art, stufe }: { art: string; stufe: string }) => {
    const kind = ({
      chat: t("Short conversation"), question: t("Short question"), data: t("Question about your data"), web: t("Quick web lookup"),
      text: t("Writing or longer conversation"), effect: t("Email, call or quote"), code: t("Programming"), analysis: t("Analysis or planning"), long: t("Very long text"),
    } as Record<string, string>)[art];
    const level = ({ small: t("a small model is enough"), medium: t("a medium model fits"), large: t("needs a large model"), top: t("needs a top model") } as Record<string, string>)[stufe];
    return kind && level ? `${kind}: ${level}` : null;
  };
}

/** Own servers share the slot "local" with OpenRouter and have no logo. */
function ProviderSign({ provider }: { provider: Pick<Provider, "id" | "name"> }) {
  const id = /openrouter/i.test(provider.name) ? "openrouter" : provider.id;
  return id in AI_LOGO_PATHS ? <AiLogo id={id} groesse={17} /> : <Brain size={16} aria-hidden="true" />;
}

/** "local:vendor/model-name" -> "model-name" */
const shortName = (spec: string) => spec.slice(spec.indexOf(":") + 1).split("/").at(-1)!;
const PER_PROVIDER = 40;

// A draft may cross one SPA navigation only. Never put it in a query
// parameter, browser storage, or a request before the user submits it.
let handoff: { draft:string; expires:number } | undefined;
export function takePlanDraft(){
  const item=handoff;
  handoff=undefined;
  return item && Date.now()<item.expires ? item.draft : "";
}
// Keep the button mounted for keyboard focus. Only a deliberate tap starts a new effect.
function DepthButton({ depth, label, selected, pick }: {
  depth: ChatChoice["denktiefe"]; label: string; selected: boolean; pick: () => void;
}) {
  const [tap, setTap] = useState(0);
  const animated = depth === "high" || depth === "xhigh" || depth === "max";
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={() => {
      if (animated && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) setTap(n => n + 1);
      pick();
    }}>
      {label}
      {selected && tap > 0 && (
        <span key={tap} aria-hidden="true" className="depth-flare" data-level={depth}
          onAnimationEnd={event => { if (event.target === event.currentTarget && event.animationName === "depth-fade") setTap(0); }}>
          {depth !== "high" && <span className="depth-trail" />}
          {depth === "max" && Array.from({ length: 8 }, (_, i) => <i key={i} />)}
        </span>
      )}
    </button>
  );
}

export function ModelMenu({ choice, onChange, used, disabled, planDraft }: {
  planDraft?:string;
  choice: ChatChoice; onChange: (choice: ChatChoice) => void; used: UsedModel | null; disabled?: boolean;
}) {
  const t = useT();
  const depthText = useDepthText();
  const demandText = useDemandText();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"start" | "modelle">("start");
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const loading = useRef(false);

  const load = async () => {
    if (loading.current) return;
    loading.current = true; setError(null);
    try { setProviders((await api<{ anbieter?: Provider[] }>("/lukas/modelle")).anbieter ?? []); }
    catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Models unavailable")); }
    finally { loading.current = false; }
  };
  // The chosen model's levels are needed as soon as the menu opens.
  useEffect(() => { if (open && !providers) void load(); if (!open) { setView("start"); setSearch(""); } }, [open]);

  const connected = (providers ?? []).filter(p => p.verbunden);
  const find = (spec: string) => connected.flatMap(p => p.modelle.map(m => ({ spec: `${p.id}:${m.id}`, model: m, provider: p }))).find(m => m.spec === spec);
  const current = choice.modell === "auto" ? undefined : find(choice.modell);
  // With an automatic model every level stays available. The server takes the nearest one the model has.
  const depths: readonly Depth[] = choice.modell === "auto" || !current ? DEPTHS : (current.model.denken ?? []);
  const modelName = choice.modell === "auto" ? t("Auto") : current?.model.name ?? shortName(choice.modell);
  const pick = (spec: string) => {
    const levels = spec === "auto" ? DEPTHS : find(spec)?.model.denken ?? [];
    onChange({ modell: spec, denktiefe: choice.denktiefe !== "auto" && levels.includes(choice.denktiefe) ? choice.denktiefe : "auto" });
    setView("start"); setSearch("");
  };
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="chat-modell" disabled={disabled} data-testid="button-model"
          aria-label={t("Model and thinking depth: {model}, {depth}", { model: modelName, depth: depthText(choice.denktiefe).name })}>
          <Sparkles size={15} aria-hidden="true" />
          <span>{modelName}</span>
          {choice.denktiefe !== "auto" && <small>{depthText(choice.denktiefe).name}</small>}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={10} collisionPadding={12} className="chat-menue" aria-label={t("Model and thinking depth")}>
        {view === "start" ? <>
          <h3>{t("Model")}</h3>
          <button type="button" className="chat-menue-wahl" aria-pressed={choice.modell === "auto"} onClick={() => pick("auto")}>
            <span className="chat-menue-zeichen"><Sparkles size={16} aria-hidden="true" /></span>
            <span><strong>{t("Auto")}</strong><small>{t("Lukas picks the best connected model for each task")}</small></span>
            {choice.modell === "auto" && <Check size={16} aria-hidden="true" />}
          </button>
          <button type="button" className="chat-menue-wahl" aria-pressed={choice.modell !== "auto"} onClick={() => setView("modelle")}>
            <span className="chat-menue-zeichen">{current ? <ProviderSign provider={current.provider} /> : <Brain size={16} aria-hidden="true" />}</span>
            <span><strong>{choice.modell === "auto" ? t("Choose a model") : modelName}</strong><small>{current ? current.provider.name : t("From every connected provider")}</small></span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>

          <Link className="chat-menue-wahl" href="/chatgpt" onClick={()=>{handoff={draft:planDraft || "",expires:Date.now()+5000}}}><Plug size={16} /><strong>{t("ChatGPT plan")}</strong><ChevronRight size={16} /></Link>
          <h3>{t("Thinking depth")}</h3>
          {depths.length === 0 ? <p className="chat-menue-text">{t("This model has no adjustable thinking depth.")}</p> : (
            <div role="radiogroup" aria-label={t("Thinking depth")} className="chat-tiefe">
              {(["auto", ...depths] as const).map(depth => (
                <DepthButton key={depth} depth={depth} label={depthText(depth).name}
                  selected={choice.denktiefe === depth} pick={() => onChange({ ...choice, denktiefe: depth })} />
              ))}
            </div>
          )}
          {depths.length > 0 && <p className="chat-menue-text">{depthText(choice.denktiefe).hint}.</p>}
          {used && <p className="chat-menue-zuletzt">{t("Last used")}: {find(used.modell)?.model.name ?? shortName(used.modell)}{used.denktiefe && ` · ${depthText(used.denktiefe).name}`}{used.eigenerServer && ` · ${t("on your own server")}`}{used.bedarf && demandText(used.bedarf) && <><br />{demandText(used.bedarf)}</>}</p>}
          {error && <p role="alert" className="chat-menue-text">{error}</p>}
        </> : <>
          <div className="chat-menue-suche">
            <button type="button" onClick={() => setView("start")} aria-label={t("Back")}><ChevronRight size={18} aria-hidden="true" /></button>
            <label><Search size={15} aria-hidden="true" /><input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("Search models")} aria-label={t("Search models")} /></label>
          </div>
          <div className="chat-menue-liste">
            {!providers && !error && <p className="chat-menue-text" role="status"><Loader2 size={14} className="animate-spin" /> {t("Loading models …")}</p>}
            {error && <p role="alert" className="chat-menue-text">{error} <button type="button" onClick={() => void load()}>{t("Try again #2")}</button></p>}
            {connected.map(p => {
              // Lukas works with tools. A model without them could only talk.
              const models = p.modelle.filter(m => !m.ohneWerkzeuge && words.every(w => `${m.id} ${m.name} ${p.name}`.toLowerCase().includes(w)));
              if (!models.length && !p.fehler) return null;
              return (
                <section key={p.id}>
                  <h3>{p.name}</h3>
                  {p.fehler && <p className="chat-menue-text">{apiMessage(p.fehler, t)}</p>}
                  {models.slice(0, PER_PROVIDER).map(m => {
                    const spec = `${p.id}:${m.id}`;
                    return (
                      <button key={m.id} type="button" className="chat-menue-wahl" aria-pressed={choice.modell === spec} onClick={() => pick(spec)}>
                        <span className="chat-menue-zeichen"><ProviderSign provider={p} /></span>
                        <span><strong>{m.name}</strong><small>{m.denken?.length ? t("Thinking depth up to {depth}", { depth: depthText(m.denken.at(-1)!).name }) : t("No adjustable thinking depth")}</small></span>
                        {choice.modell === spec && <Check size={16} aria-hidden="true" />}
                      </button>
                    );
                  })}
                  {models.length > PER_PROVIDER && <p className="chat-menue-text">{t("{n} more. Search to find them.", { n: models.length - PER_PROVIDER })}</p>}
                </section>
              );
            })}
            {providers && connected.length === 0 && <p className="chat-menue-text">{t("No provider connected yet.")} <Link href="/einstellungen">{t("Connect AI")}</Link></p>}
          </div>
        </>}
      </PopoverContent>
    </Popover>
  );
}

type Plugin = { id: number; name: string; status: string; enabled: boolean };

export function PlusMenu({ onFiles, search, disabled }: {
  onFiles: (files: FileList | null) => Promise<void> | void;
  /** What a search with Google starts with. */ search: () => string;
  disabled?: boolean;
}) {
  const t = useT();
  const [google, setGoogle] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [plugins, setPlugins] = useState<Plugin[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const media = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  // Only a touch device opens a camera here. A desktop browser would show the same file dialog twice.
  const [touch] = useState(() => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setFailed(false);
    api<{ servers?: Plugin[] }>("/lukas/mcp").then(data => { if (current) setPlugins(data.servers ?? []); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [open]);

  const toggle = async (plugin: Plugin, enabled: boolean) => {
    if (saving !== null) return;
    setSaving(plugin.id); setFailed(false);
    try {
      await api(`/lukas/mcp/${plugin.id}`, { method: "PATCH", body: { enabled } });
      setPlugins(list => list?.map(p => p.id === plugin.id ? { ...p, enabled } : p) ?? null);
    } catch { setFailed(true); }
    finally { setSaving(null); }
  };
  const chosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    // The list empties with the field, so wait for the upload before allowing the same file again.
    void Promise.resolve(onFiles(input.files)).finally(() => { input.value = ""; });
  };
  const entry = (ref: React.RefObject<HTMLInputElement | null>, Icon: typeof FileIcon, name: string, hint: string) => (
    <button type="button" className="chat-menue-wahl" onClick={() => { ref.current?.click(); setOpen(false); }}>
      <span className="chat-menue-zeichen"><Icon size={17} aria-hidden="true" /></span><span><strong>{name}</strong><small>{hint}</small></span>
    </button>
  );

  return (
    <>
      <input ref={files} type="file" multiple className="hidden" onChange={chosen} aria-label={t("Files")} data-testid="input-files" />
      <input ref={media} type="file" multiple accept="image/*,video/*" className="hidden" onChange={chosen} aria-label={t("Photos and videos")} />
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={chosen} aria-label={t("Camera")} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="chat-plus" disabled={disabled} aria-label={t("Add files or plugins")} data-testid="button-attach"><Plus size={21} aria-hidden="true" /></button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={10} collisionPadding={12} className="chat-menue" aria-label={t("Add files or plugins")}>
          {entry(media, ImageIcon, t("Photos and videos"), t("From your gallery or computer"))}
          {touch && entry(camera, Camera, t("Camera"), t("Take a photo now"))}
          {entry(files, FileIcon, t("Files"), t("PDF, text and other documents, up to 20 MB each"))}
          <button type="button" className="chat-menue-wahl" onClick={() => { setOpen(false); setGoogle(search()); }}>
            <span className="chat-menue-zeichen"><Globe size={17} aria-hidden="true" /></span><span><strong>{t("Search with Google")}</strong><small>{t("Opens in your browser")}</small></span>
          </button>
          <h3>{t("Plugins")}</h3>
          {!plugins && !failed && <p className="chat-menue-text" role="status"><Loader2 size={14} className="animate-spin" /> {t("Loading …")}</p>}
          {failed && <p role="alert" className="chat-menue-text">{t("Could not load or change plugins. Please try again.")}</p>}
          {plugins?.length === 0 && <p className="chat-menue-text">{t("No plugin connected yet.")}</p>}
          {plugins?.map(plugin => (
            <label key={plugin.id} className="chat-menue-wahl chat-menue-schalter">
              <span className="chat-menue-zeichen"><Plug size={16} aria-hidden="true" /></span>
              <span><strong>{plugin.name}</strong><small>{plugin.status !== "connected" ? t("Sign-in required") : plugin.enabled ? t("Active in all conversations") : t("Off")}</small></span>
              {plugin.status === "connected" && <Switch checked={plugin.enabled} disabled={saving !== null} onCheckedChange={on => void toggle(plugin, on)} aria-label={plugin.name} />}
            </label>
          ))}
          <Link href="/plugins" className="chat-menue-link">{t("Manage plugins")}<ChevronRight size={15} aria-hidden="true" /></Link>
        </PopoverContent>
      </Popover>
      {google !== null && <GoogleSearch start={google} onClose={() => setGoogle(null)} />}
    </>
  );
}
