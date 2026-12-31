// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUp, Square, Trash2, UserRoundPlus } from "lucide-react";
import { getGetGroupQueryKey, getGetGroupsQueryKey, useDeleteGroup, useGetGroup, useSendGroupMessage, useStopGroup, useUpdateGroup, type Agent } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { AgentFace } from "@/components/agent-face";
import { ChatContent } from "@/components/chat-content";
import { Error, Loading } from "@/components/page";
import { AGENT_LIGHT } from "@/lib/agents";
import { chatTime } from "@/lib/chat-time";
import { useT } from "@/lib/i18n";
import { reasonOf } from "@/lib/plan-words";

/** Lukas is a member like the others. He is no agent, so the list of agents does not name him. */
export const personOf = (id: string, agents: Agent[]) => id === "lukas" ? { id, name: "Lukas", colour: "eis" as const } : agents.find(a => a.id === id) ?? { id, name: id, colour: "graphit" as const };

/** One conversation with one or more agents. Everybody sees what the others wrote; "@name" picks somebody. */
export function GroupChat({ id, agents, onBack, onMembers }: { id: number; agents: Agent[]; onBack: () => void; onMembers: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const key = getGetGroupQueryKey(id);
  const { data: group, isError, refetch } = useGetGroup(id, undefined, { query: { queryKey: key, refetchInterval: query => query.state.data?.running ? 1500 : 15_000 } });
  const send = useSendGroupMessage(), stop = useStopGroup(), rename = useUpdateGroup(), remove = useDeleteGroup();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [sure, setSure] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null), end = useRef<HTMLDivElement>(null);
  const messages = group?.messages ?? [], people = (group?.members ?? []).map(m => personOf(m, agents));
  const running = !!group?.running || send.isPending;
  useLayoutEffect(() => { end.current?.scrollIntoView?.({ block: "end" }); }, [messages.length, running]);
  // The list shows the last words of each conversation.
  useEffect(() => { void qc.invalidateQueries({ queryKey: getGetGroupsQueryKey() }); }, [qc, messages.length, group?.name]);
  const attempt = async (work: () => Promise<unknown>, otherwise: string) => {
    setProblem("");
    try { await work(); return true; } catch (error) { setProblem(reasonOf(error, otherwise)); return false; }
    finally { void qc.invalidateQueries({ queryKey: key }); }
  };
  const submit = async () => {
    const said = text.trim();
    if (!said || running) return;
    setText("");
    if (!await attempt(() => send.mutateAsync({ id, data: { text: said } }), t("Could not send. Your draft is still here."))) setText(now => now || said);
  };
  // "@" at the end of what is written offers the people of this conversation.
  const mention = /(?:^|\s)@([\p{L}\p{N}_-]*)$/u.exec(text);
  const offered = mention && people.length > 1 ? people.filter(p => [p.id, p.name].some(n => n.toLowerCase().startsWith(mention[1].toLowerCase()))) : [];
  const call = (person: string) => { setText(now => now.replace(/@[\p{L}\p{N}_-]*$/u, `@${person} `)); field.current?.focus(); };
  const title = group?.name ?? t("Conversation");

  return <section className="gruppe" aria-label={title}>
    <header className="gruppe-kopf">
      <button type="button" onClick={onBack} aria-label={t("Back to the agents")}><ArrowLeft size={20} /></button>
      <div>
        <input key={group?.name} defaultValue={title} aria-label={t("Name of the conversation")} maxLength={80} readOnly={!group}
          onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
          onBlur={e => { const name = e.target.value.trim(); if (name && name !== group?.name) void attempt(() => rename.mutateAsync({ id, data: { name } }), t("Could not rename the conversation.")); }} />
        <p>{people.map(p => p.name).join(", ")}</p>
      </div>
      <button type="button" onClick={onMembers} disabled={running} aria-label={t("Choose members")}><UserRoundPlus size={19} /></button>
      {sure
        ? <button type="button" className="gruppe-weg" onClick={() => void attempt(async () => { await remove.mutateAsync({ id }); void qc.invalidateQueries({ queryKey: getGetGroupsQueryKey() }); onBack(); }, t("Could not delete the conversation. Please try again."))}>{t("Really delete")}</button>
        : <button type="button" onClick={() => setSure(true)} aria-label={t("Delete conversation")}><Trash2 size={18} /></button>}
    </header>
    <div className="gruppe-verlauf" role="log" aria-label={t("Messages")}>
      {!group && (isError ? <><Error text={t("Could not load the conversation.")} /><button type="button" className="agent-selbst" onClick={() => void refetch()}>{t("Reload")}</button></> : <Loading />)}
      {group && messages.length === 0 && !running && <p className="gruppe-leer">{people.length > 1
        ? t("Ask something, and everybody has a say. With @name you turn to one of them.")
        : t("Write what it should do. It answers here.")}</p>}
      {messages.map((m, i) => {
        const own = m.from === "user", person = own ? null : personOf(m.from, agents), follows = i > 0 && messages[i - 1].from === m.from;
        return <article key={m.id} data-own={own || undefined} data-failed={m.failed || undefined} style={person ? { "--robot-accent": AGENT_LIGHT[person.colour as keyof typeof AGENT_LIGHT] } as React.CSSProperties : undefined}>
          {person && (follows ? <span className="agent-gesicht" /> : <AgentFace id={person.id} colour={person.colour as keyof typeof AGENT_LIGHT} />)}
          <div>
            {person && !follows && <h3>{agents.some(agent => agent.id === m.from) ? person.name : m.name || person.name}<time>{chatTime(m.createdAt)}</time></h3>}
            {own ? <p>{m.text}</p> : <ChatContent text={m.text} />}
          </div>
        </article>;
      })}
      {running && <p className="gruppe-schreibt" role="status"><i className="chat-puls" aria-hidden="true" />{group?.speaking ? t("{v1} is writing …", { v1: personOf(group.speaking, agents).name }) : t("Working …")}</p>}
      <div ref={end} />
    </div>
    <div className="gruppe-eingabe">
      {problem && <Error text={problem} />}
      {offered.length > 0 && <div className="gruppe-namen" role="group" aria-label={t("Members")}>{offered.map(p => <button key={p.id} type="button" onMouseDown={e => e.preventDefault()} onClick={() => call(p.id)}><AgentFace id={p.id} colour={p.colour as keyof typeof AGENT_LIGHT} />{p.name}</button>)}</div>}
      <div className="home-composer">
        <textarea ref={field} rows={1} value={text} onChange={e => setText(e.target.value)} aria-label={t("Message to the group")} placeholder={people.length > 1 ? t("Message to everybody …") : t("Message to {v1} …", { v1: people[0]?.name ?? "" })}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (offered.length && mention![1]) call(offered[0].id); else void submit(); } }} />
        <div className="home-composer-actions">
          {group?.running
            ? <button type="button" className="home-send" aria-label={t("Stop reply")} disabled={stop.isPending} onClick={() => void attempt(() => stop.mutateAsync({ id }), t("Could not stop. Please try again."))}><Square size={14} className="fill-current" /></button>
            : <button type="button" className="home-send" aria-label={t("Send")} disabled={!text.trim() || running} onClick={() => void submit()}><ArrowUp size={21} /></button>}
        </div>
      </div>
    </div>
  </section>;
}
