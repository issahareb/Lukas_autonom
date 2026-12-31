// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./message-menu.css";
import { useRef, type PointerEvent } from "react";
import { MoreHorizontal, Send } from "lucide-react";
import type { Agent, AnthropicMessageModell } from "@workspace/api-client-react";
import { useDepthText, type Depth } from "@/components/chat-options";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/lib/i18n";

/** "/agent texter Schreib mir eine Einladung": a task for one of the agents. */
export function agentCall(text: string) {
  const m = /^\/agent\s+@?([\p{L}\p{N}_-]+)\s+(\S[\s\S]*)$/iu.exec(text.trim());
  return m && { agent: m[1].toLowerCase(), task: m[2] };
}
export const passTo = (agent: string, text: string) => `/agent ${agent} ${agentCall(text)?.task ?? text}`;

/** A long press with a finger. A mouse has the button. */
export function useLongPress(run?: () => void) {
  const timer = useRef(0), from = useRef({ x: 0, y: 0 });
  const end = () => clearTimeout(timer.current);
  if (!run) return {};
  return {
    onPointerDown: (e: PointerEvent) => { if (e.pointerType !== "touch") return; from.current = { x: e.clientX, y: e.clientY }; end(); timer.current = window.setTimeout(run, 450); },
    onPointerMove: (e: PointerEvent) => { if (Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > 10) end(); },
    onPointerUp: end, onPointerCancel: end,
  };
}

/** At an own message: who answered it, and who else could. */
export function MessageMenu({ used, agents, open, onOpen, onPass, disabled }: {
  used?: AnthropicMessageModell | null; agents: Agent[]; open: boolean; onOpen: (open: boolean) => void; onPass: (agent: string) => void; disabled?: boolean;
}) {
  const t = useT(), depth = useDepthText();
  const name = used?.modell.replace(/^[a-z]+:/, "").split("/").pop();
  return <Popover open={open} onOpenChange={onOpen}>
    <PopoverTrigger asChild><button type="button" className="chat-copy" aria-label={t("Modell und „Senden an“")}><MoreHorizontal size={16} /></button></PopoverTrigger>
    <PopoverContent align="end" className="nachricht-menue">
      <p>{used
        ? <><small>{used.auto ? t("Auto hat gewählt") : t("Von dir gewählt")}</small><strong>{name}</strong>
          <span>{[used.denktiefe && `${t("Denktiefe")}: ${depth(used.denktiefe as Depth)?.name ?? used.denktiefe}`, used.eigenerServer && t("on your own server")].filter(Boolean).join(" · ")}</span></>
        : <small>{t("Zu dieser Nachricht ist kein Modell gespeichert")}</small>}</p>
      {agents.length > 0 && <>
        <h3>{t("Senden an …")}</h3>
        <ul>{agents.map(agent => <li key={agent.id}><button type="button" disabled={disabled} onClick={() => { onOpen(false); onPass(agent.id); }}>
          <Send size={15} aria-hidden="true" /><span><strong>{agent.name}</strong><small>{agent.purpose}</small></span>
        </button></li>)}</ul>
      </>}
    </PopoverContent>
  </Popover>;
}
