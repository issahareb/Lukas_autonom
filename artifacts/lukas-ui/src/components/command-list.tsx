// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import "./command-list.css";
import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { matchingCommands, slashCommands } from "@/lib/commands";
import { useT } from "@/lib/i18n";

/**
 * The commands over a message bar while somebody types "/". The field keeps the focus:
 * arrows choose, Enter or Tab takes one, Escape leaves the text as it is.
 */
export function useCommandList(draft: string, onPick: (text: string) => void, enabled = true) {
  const t = useT();
  const id = useId();
  const commands = useMemo(() => slashCommands(t), [t]);
  const [index, setIndex] = useState(0);
  const [settled, setSettled] = useState<string | null>(null);
  const shown = enabled && draft !== settled ? matchingCommands(draft, commands) : [];
  const chosen = Math.min(index, shown.length - 1);
  const pick = (text: string) => { setSettled(text); setIndex(0); onPick(text); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!shown.length || event.nativeEvent.isComposing) return false;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) setIndex((chosen + step + shown.length) % shown.length);
    // A command that is already complete is sent like any other message.
    else if (event.key === "Enter" && draft === shown[chosen].text) return false;
    else if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") pick(shown[chosen].text);
    else if (event.key === "Escape") setSettled(draft);
    else return false;
    event.preventDefault();
    return true;
  };
  return {
    onKeyDown,
    field: shown.length ? { "aria-controls": id, "aria-activedescendant": `${id}-${shown[chosen].id}` } : {},
    list: shown.length > 0 && <ul id={id} role="listbox" aria-label={t("Commands")} className="befehle">
      {shown.map((command, i) => <li key={command.id} id={`${id}-${command.id}`} role="option" aria-selected={i === chosen}
        onPointerMove={() => i !== chosen && setIndex(i)} onMouseDown={event => event.preventDefault()} onClick={() => pick(command.text)}>
        <i aria-hidden="true"><command.icon size={17} /></i>
        <span><strong>/{command.name}</strong><small>{command.about}</small></span>
      </li>)}
    </ul>,
  };
}
