// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiMessage } from "@/lib/api-message";
import { api } from "@/lib/lukas-api";
import { useT } from "@/lib/i18n";

/** The operator's own model servers. They take the small tasks in the chat, everything else keeps its model. */
export type OwnServer = {
  id: string; name: string; adresse: string; quelle: "hoster" | "dashboard"; erreichbar: boolean; modelle: string[]; hinweis?: string;
};
type Answer = { server?: OwnServer[]; modelle?: number };
const PATH = "/lukas/ki/zugaenge";

export function OwnServers() {
  const t = useT();
  const [servers, setServers] = useState<OwnServer[] | null>(null);
  const [form, setForm] = useState({ adresse: "", name: "", schluessel: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const run = useCallback(async (what: string, call: () => Promise<Answer>) => {
    setBusy(what); setError(""); setNotice("");
    try { const answer = await call(); setServers(answer.server ?? []); return answer; }
    catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Error")); return null; }
    finally { setBusy(null); }
  }, [t]);
  useEffect(() => { void run("laden", () => api<Answer>(PATH)); }, [run]);

  async function add() {
    const answer = await run("neu", () => api<Answer>(`${PATH}/server`, {
      method: "PUT", body: { basisUrl: form.adresse.trim(), bezeichnung: form.name.trim(), schluessel: form.schluessel.trim() },
    }));
    if (!answer) return;
    setForm({ adresse: "", name: "", schluessel: "" });
    setNotice(t("Server added. {n} models found.", { n: answer.modelle ?? 0 }));
  }
  const field = (key: keyof typeof form) => ({ value: form[key], disabled: busy === "neu", onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value })) });

  return (
    <div className="grid gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 font-semibold"><Server size={16} aria-hidden="true" /> {t("Own servers for quick answers")}</p>
          <p className="text-sm text-muted-foreground">{t("Short questions, questions about your data and web lookups go to your own models first. If a server is down, the next one or a small model from your provider takes over.")}</p>
        </div>
        <button type="button" className="kiv-neu" disabled={!!busy} onClick={() => void run("laden", () => api<Answer>(PATH))} aria-label={t("Reload servers")}>
          <RefreshCw size={14} className={busy === "laden" ? "animate-spin" : ""} />
        </button>
      </div>

      {servers && servers.length > 0 && (
        <ul className="kiv-gefunden" aria-label={t("Own servers")}>
          {servers.map((s) => (
            <li key={s.id}>
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-semibold">
                  <span className={`size-2 shrink-0 rounded-full ${s.erreichbar ? "bg-[color:var(--ok)]" : "bg-[color:var(--bad)]"}`} aria-hidden="true" />
                  <span className="truncate">{s.name}</span>
                  <span className="text-xs font-normal text-muted-foreground">{s.erreichbar ? t("reachable") : t("not reachable")}</span>
                </p>
                <p className="kiv-modelle">{s.adresse}</p>
                {s.modelle.length > 0 && <p className="kiv-modelle">{s.modelle.slice(0, 4).join(" · ")}{s.modelle.length > 4 ? " …" : ""}</p>}
                {s.hinweis && <p className="kiv-warnung mt-1">{apiMessage(s.hinweis, t)}</p>}
              </div>
              {s.quelle === "dashboard"
                ? <button type="button" className="kiv-trennen shrink-0" disabled={!!busy} aria-label={t("Remove {name}", { name: s.name })} onClick={() => void run(s.id, () => api<Answer>(`${PATH}/${s.id}`, { method: "DELETE" }))}>
                    {busy === s.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  </button>
                : <span className="kiv-quelle shrink-0 text-xs">{t("set by host")}</span>}
            </li>
          ))}
        </ul>
      )}

      <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (form.adresse.trim() && !busy) void add(); }}>
        <Input className="sm:col-span-2" placeholder="https://ki.example.com" inputMode="url" autoComplete="off" spellCheck={false} aria-label={t("Server address")} {...field("adresse")} />
        <Input placeholder={t("Name (optional)")} maxLength={60} aria-label={t("Server name")} {...field("name")} />
        <Input type="password" autoComplete="off" spellCheck={false} placeholder={t("Key (if needed)")} aria-label={t("Key of the server")} {...field("schluessel")} />
        <Button type="submit" className="w-fit" disabled={!form.adresse.trim() || !!busy}>
          {busy === "neu" ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} {t("Check & add")}
        </Button>
      </form>
      {notice && <p role="status" className="text-sm text-[color:var(--ok)]">{notice}</p>}
      {error && <p role="alert" className="text-sm text-[color:var(--bad)]">{error}</p>}

      <details className="kiv-guide">
        <summary>{t("How to prepare a server")}</summary>
        <ol>
          <li>{t("Install Ollama and load a model that can use tools.")} <code>ollama pull qwen3:8b</code></li>
          <li>{t("Give it a large enough context window and keep the model in memory. Otherwise the first answer takes long.")} <code>OLLAMA_CONTEXT_LENGTH=32768 OLLAMA_KEEP_ALIVE=-1</code></li>
          <li>{t("Never put the port on the internet without protection. Use https with a key or a private network (VPN).")}</li>
          <li>{t("Enter the address here. With several servers Lukas spreads conversations and uses the largest model for lookups.")}</li>
        </ol>
      </details>
    </div>
  );
}
