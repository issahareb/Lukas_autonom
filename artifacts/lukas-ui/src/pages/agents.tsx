// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./goals.css";
import "./agents.css";
import { useState } from "react";
import { Binoculars, LineChart, MessagesSquare, Pencil, PenLine, Plus, ShieldQuestion, UsersRound } from "lucide-react";
import { getGetGroupQueryKey, getGetGroupsQueryKey, useCreateGroup, useGetAgents, useGetGroups, useUpdateGroup, type Agent, type AgentGroup } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { AgentFace } from "@/components/agent-face";
import { AgentForm } from "@/components/agent-form";
import { GroupChat, personOf } from "@/components/group-chat";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Error, Loading, Page } from "@/components/page";
import { abilities } from "@/lib/agents";
import { useT } from "@/lib/i18n";
import { reasonOf } from "@/lib/plan-words";

const MAX_MEMBERS = 6;

/** Helpers with a job of their own: build one, write with it, or let several talk to each other. */
export default function Agents() {
  const t = useT();
  const qc = useQueryClient();
  const agents = useGetAgents(), create = useCreateGroup();
  const groups = useGetGroups({ query: { queryKey: getGetGroupsQueryKey(), refetchInterval: query => query.state.data?.some(g => g.running) ? 4000 : 30_000 } });
  const [open, setOpen] = useState<number | null>(null);
  const [form, setForm] = useState<{ agent?: Agent; idea?: string } | null>(null);
  const [choosing, setChoosing] = useState<AgentGroup | "new" | null>(null);
  const [problem, setProblem] = useState("");
  const all = agents.data ?? [], talks = groups.data ?? [];
  const current = talks.find(g => g.id === open);

  /** With one agent there is one conversation. It is opened again instead of beginning a second one. */
  const write = async (agent: Agent) => {
    const known = talks.find(g => g.members.length === 1 && g.members[0] === agent.id);
    if (known) return setOpen(known.id);
    if (create.isPending) return;
    setProblem("");
    try {
      const group = await create.mutateAsync({ data: { members: [agent.id] } });
      void qc.invalidateQueries({ queryKey: getGetGroupsQueryKey() });
      setOpen(group.id);
    } catch (error) { setProblem(reasonOf(error, t("Could not start a conversation. Please try again."))); }
  };
  const dialogs = <>
    {form && <AgentForm {...form} onClose={() => setForm(null)} onSaved={agent => { const fresh = !form.agent; setForm(null); if (fresh) void write(agent); }} />}
    {choosing && <Members group={choosing === "new" ? null : choosing} agents={all} onClose={() => setChoosing(null)} onDone={id => { setChoosing(null); setOpen(id); }} />}
  </>;
  if (open !== null) return <>{dialogs}<GroupChat key={open} id={open} agents={all} onBack={() => setOpen(null)} onMembers={() => current && setChoosing(current)} /></>;

  const templates = [
    { icon: LineChart, name: t("Test trading strategies"), idea: t("An agent that simulates trading strategies with past prices, counts fees, compares them and says honestly whether they pay off. It never trades for real.") },
    { icon: Binoculars, name: t("Watch the competition"), idea: t("An agent that watches how companies like mine advertise: websites, posts, offers. It reports what is new and what I can learn from it, with sources.") },
    { icon: PenLine, name: t("Write texts"), idea: t("An agent that writes posts, newsletters and website texts in my tone, asks when something is unclear and never invents facts.") },
    { icon: ShieldQuestion, name: t("Check ideas critically"), idea: t("An agent that looks for the weak point in every plan, names risks and missing evidence, and suggests how to test it cheaply.") },
  ];
  return <Page titel={t("Agents")} unterzeile={t("Helpers with a job of their own. Let several talk to each other, and the best idea wins.")}
    aktionen={<Button className="gap-2 rounded-full" onClick={() => setForm({})}><Plus className="h-4 w-4" /> {t("New agent")}</Button>}>
    {dialogs}
    {problem && <Error text={problem} />}
    {agents.isError && <><Error text={t("Could not load the agents.")} /><Button variant="outline" onClick={() => void agents.refetch()}>{t("Reload")}</Button></>}
    {agents.isLoading && <Loading />}

    {all.length > 0 && <section className="agenten-teil">
      <div className="agenten-titel"><h2>{t("Conversations")}</h2><button type="button" onClick={() => setChoosing("new")}><UsersRound size={16} aria-hidden="true" />{t("New group")}</button></div>
      {talks.length === 0
        ? <button type="button" className="gespraech gespraech--neu" onClick={() => setChoosing("new")}><i aria-hidden="true"><MessagesSquare size={20} /></i><span><strong>{t("Bring several to one table")}</strong><small>{t("Ask once, and everybody has a say. Lukas can join in.")}</small></span></button>
        : <ul className="gespraeche">{talks.map(group => {
          const people = group.members.map(m => personOf(m, all));
          return <li key={group.id}><button type="button" className="gespraech" onClick={() => setOpen(group.id)}>
            <span className="gespraech-koepfe" aria-hidden="true">{people.slice(0, 3).map(p => <AgentFace key={p.id} id={p.id} colour={p.colour} />)}</span>
            <span><strong>{group.name}</strong><small>{group.running && group.speaking ? t("{v1} is writing …", { v1: personOf(group.speaking, all).name }) : group.last || people.map(p => p.name).join(", ")}</small></span>
            {group.running && <i className="chat-puls" aria-hidden="true" />}
          </button></li>;
        })}</ul>}
    </section>}

    {all.length > 0 && <section className="agenten-teil">
      <div className="agenten-titel"><h2>{t("Your agents")}</h2></div>
      <ul className="agenten">{[...all].sort((a, b) => Number(a.builtIn) - Number(b.builtIn)).map(agent => <li key={agent.id} className="agent">
        <button type="button" className="agent-oeffnen" onClick={() => void write(agent)}>
          <AgentFace id={agent.id} colour={agent.colour} />
          <span><strong>{agent.name}</strong><small>{agent.purpose}</small></span>
        </button>
        <div className="agent-fuss">
          <span>{abilities(t).filter(a => agent.abilities.includes(a.id)).slice(0, 4).map(({ id, icon: Icon, name }) => <i key={id} title={name}><Icon size={14} aria-hidden="true" /><span className="sr-only">{name}</span></i>)}</span>
          {!agent.builtIn && <button type="button" onClick={() => setForm({ agent })} aria-label={t("Edit {v1}", { v1: agent.name })}><Pencil size={15} /></button>}
        </div>
      </li>)}</ul>
    </section>}

    {!agents.isLoading && !agents.isError && <section className="agenten-teil">
      <div className="agenten-titel"><h2>{t("Start with an idea")}</h2></div>
      <div className="ziel-ideen agenten-ideen">{templates.map(({ icon: Icon, name, idea }) => <button key={name} type="button" onClick={() => setForm({ idea })}>
        <i aria-hidden="true"><Icon size={19} /></i><span><strong>{name}</strong></span>
      </button>)}</div>
    </section>}
  </Page>;
}

function Members({ group, agents, onClose, onDone }: { group: AgentGroup | null; agents: Agent[]; onClose: () => void; onDone: (id: number) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const create = useCreateGroup(), update = useUpdateGroup();
  const [chosen, setChosen] = useState<string[]>(group?.members ?? ["lukas"]);
  const [problem, setProblem] = useState("");
  const busy = create.isPending || update.isPending;
  const save = async () => {
    if (busy) return;
    setProblem("");
    try {
      const saved = group ? await update.mutateAsync({ id: group.id, data: { members: chosen } }) : await create.mutateAsync({ data: { members: chosen } });
      void qc.invalidateQueries({ queryKey: getGetGroupsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetGroupQueryKey(saved.id) });
      onDone(saved.id);
    } catch (error) { setProblem(reasonOf(error, t("Could not save the members."))); }
  };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="agent-fenster">
      <DialogHeader><DialogTitle>{group ? t("Choose members") : t("New group")}</DialogTitle><DialogDescription>{t("Up to {n}. They read each other, can disagree and ask each other.", { n: MAX_MEMBERS })}</DialogDescription></DialogHeader>
      <div className="agenten-wahl" role="group" aria-label={t("Members")}>
        {["lukas", ...agents.map(a => a.id)].map(id => {
          const person = personOf(id, agents), on = chosen.includes(id);
          return <button key={id} type="button" aria-pressed={on} disabled={!on && chosen.length >= MAX_MEMBERS} onClick={() => setChosen(now => on ? now.filter(m => m !== id) : [...now, id])}><AgentFace id={id} colour={person.colour} /><span>{person.name}</span></button>;
        })}
      </div>
      {problem && <Error text={problem} />}
      <Button type="button" className="w-full rounded-full" disabled={!chosen.length || busy} onClick={() => void save()}>{group ? t("Save") : t("Start conversation")}</Button>
    </DialogContent>
  </Dialog>;
}
