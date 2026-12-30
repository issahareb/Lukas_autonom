// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from "react";
import { getGetAgentsQueryKey, useCreateAgent, useDeleteAgent, useDraftAgent, useUpdateAgent, type Agent, type AgentAbilitiesItem, type AgentColour, type AgentDraft, type AgentProfile } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { LukasAvatar } from "@/components/lukas-avatar";
import { Error } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { abilities, AGENT_LIGHT, colourNames } from "@/lib/agents";
import { useT } from "@/lib/i18n";
import { reasonOf } from "@/lib/plan-words";

const BLANK: AgentDraft = { name: "", purpose: "", prompt: "", colour: "minze", abilities: ["web", "memory"], suggestions: [] };

export const AgentFace = ({ colour, className = "" }: { colour?: AgentColour; className?: string }) =>
  <span className={"agent-gesicht " + className} style={{ "--robot-accent": AGENT_LIGHT[colour ?? "eis"] ?? AGENT_LIGHT.eis } as React.CSSProperties}><LukasAvatar expression="happy" /></span>;

/** Say in one sentence what the agent is for, then look over what Lukas made of it. */
export function AgentForm({ agent, idea: firstIdea = "", onClose, onSaved }: { agent?: Agent; idea?: string; onClose: () => void; onSaved: (agent: Agent) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [idea, setIdea] = useState(firstIdea);
  const [form, setForm] = useState<(AgentDraft & { profile?: AgentProfile }) | null>(agent ?? null);
  const [problem, setProblem] = useState("");
  const [sure, setSure] = useState(false);
  const draft = useDraftAgent(), create = useCreateAgent(), update = useUpdateAgent(), remove = useDeleteAgent();
  const busy = draft.isPending || create.isPending || update.isPending || remove.isPending;
  const set = <K extends keyof NonNullable<typeof form>>(key: K, value: NonNullable<typeof form>[K]) => setForm(now => now && { ...now, [key]: value });
  const attempt = async (work: () => Promise<void>, otherwise: string) => {
    if (busy) return;
    setProblem("");
    try { await work(); } catch (error) { setProblem(reasonOf(error, otherwise)); }
  };
  const design = () => void attempt(async () => setForm(await draft.mutateAsync({ data: { idea: idea.trim() } })), t("The draft did not work out. Describe it a little more precisely or fill in the fields yourself."));
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form?.name.trim() || !form.prompt.trim()) return;
    void attempt(async () => {
      const data = { name: form.name.trim(), purpose: form.purpose.trim(), prompt: form.prompt.trim(), colour: form.colour, abilities: form.abilities, profile: form.profile ?? null, suggestions: form.suggestions };
      const saved = agent ? await update.mutateAsync({ id: agent.id, data }) : await create.mutateAsync({ data });
      void qc.invalidateQueries({ queryKey: getGetAgentsQueryKey() });
      onSaved(saved);
    }, t("Could not save the agent. Your entries are still here."));
  };
  const dismiss = () => void attempt(async () => {
    await remove.mutateAsync({ id: agent!.id });
    void qc.invalidateQueries({ queryKey: getGetAgentsQueryKey() });
    onClose();
  }, t("Could not delete the agent."));
  const toggle = (id: AgentAbilitiesItem) => form && set("abilities", form.abilities.includes(id) ? form.abilities.filter(a => a !== id) : [...form.abilities, id]);

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="agent-fenster" onOpenAutoFocus={agent ? event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); } : undefined}>
      <DialogHeader>
        <DialogTitle>{agent ? t("Edit agent") : t("New agent")}</DialogTitle>
        <DialogDescription>{form ? t("Everything can be changed later. What reaches the outside still asks you first.") : t("Say what the agent is for. Lukas drafts the rest, and you look it over.")}</DialogDescription>
      </DialogHeader>
      {!form ? <div className="formular">
        <Textarea autoFocus aria-label={t("What is the agent for?")} placeholder={t("For example: it watches how companies like mine advertise and tells me what works.")} maxLength={2000}
          value={idea} onChange={e => setIdea(e.target.value)} className="min-h-[120px]" />
        {problem && <Error text={problem} />}
        <Button type="button" className="w-full gap-2 rounded-full" disabled={!idea.trim() || busy} onClick={design}><Sparkles className="h-4 w-4" />{draft.isPending ? t("Lukas is drafting …") : t("Have it drafted")}</Button>
        <button type="button" className="agent-selbst" disabled={busy} onClick={() => { setProblem(""); setForm({ ...BLANK, purpose: idea.trim().slice(0, 200) }); }}>{t("Fill it in myself")}</button>
      </div> : <form className="formular" onSubmit={save}>
        <div className="agent-farben" role="radiogroup" aria-label={t("Colour")}>
          <AgentFace colour={form.colour} />
          <div>{(Object.keys(AGENT_LIGHT) as AgentColour[]).map(colour => <button key={colour} type="button" role="radio" aria-checked={form.colour === colour} aria-label={colourNames(t)[colour]}
            style={{ background: AGENT_LIGHT[colour] }} onClick={() => set("colour", colour)} />)}</div>
        </div>
        <label>{t("Name")}<Input required maxLength={60} value={form.name} onChange={e => set("name", e.target.value)} /></label>
        <label>{t("What for")}<Input maxLength={200} value={form.purpose} onChange={e => set("purpose", e.target.value)} /></label>
        <label>{t("How it works")}<Textarea required value={form.prompt} onChange={e => set("prompt", e.target.value)} className="min-h-[150px]" /></label>
        <fieldset className="agent-kann"><legend>{t("What it may use")}</legend>
          {abilities(t).map(({ id, icon: Icon, name, about }) => <button key={id} type="button" aria-pressed={form.abilities.includes(id)} onClick={() => toggle(id)}>
            <Icon size={17} aria-hidden="true" /><span><strong>{name}</strong><small>{about}</small></span>
          </button>)}
        </fieldset>
        <label>{t("Thinking")}<select value={form.profile ?? ""} onChange={e => set("profile", (e.target.value || null) as AgentProfile)}>
          <option value="">{t("Chosen for each task")}</option>
          <option value="fast">{t("Fast and inexpensive")}</option>
          <option value="general">{t("Balanced")}</option>
          <option value="reasoning">{t("Thorough")}</option>
          <option value="code">{t("For code")}</option>
        </select></label>
        {problem && <Error text={problem} />}
        <Button type="submit" className="w-full rounded-full" disabled={!form.name.trim() || !form.prompt.trim() || busy}>{agent ? t("Save") : t("Create agent")}</Button>
        {agent && !agent.builtIn && <button type="button" className="agent-selbst" data-weg={sure || undefined} disabled={busy} onClick={() => sure ? dismiss() : setSure(true)}>{sure ? t("Really delete") : t("Delete agent")}</button>}
      </form>}
    </DialogContent>
  </Dialog>;
}
