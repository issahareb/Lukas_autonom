// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { ChatContent } from "@/components/chat-content";
import { advance, beginning, fresh, still, tidied } from "@/lib/text-flow";

export type FlowHandle = { finish: () => Promise<void> };
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const STEPS = 5;
/** Colours the last characters lighter, the newest one most (index.css: ::highlight(lukas-fresh-1)).
 * It marks ranges and leaves the text itself alone. Browsers without it show the words at once. */
function fadeIn(root: Element | null, count: number) {
  if (typeof Highlight === "undefined" || !CSS.highlights) return;
  const clear = () => { for (let i = 1; i <= STEPS; i++) CSS.highlights.delete(`lukas-fresh-${i}`); };
  const walker = root && document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last = walker?.lastChild() ?? null;
  for (let deeper = last; deeper; deeper = walker!.lastChild()) last = deeper;
  while (last && !last.textContent?.trim()) last = walker!.previousNode();
  if (!last || count < STEPS) return clear();
  const end = last.textContent!.length, size = Math.min(count, end) / STEPS;
  for (let i = 1; i <= STEPS; i++) {
    const range = new Range();
    range.setStart(last, Math.round(end - size * (STEPS - i + 1)));
    range.setEnd(last, Math.round(end - size * (STEPS - i)));
    CSS.highlights.set(`lukas-fresh-${i}`, new Highlight(range));
  }
  return clear;
}

/** The running answer in an even flow. It draws itself, so the rest of the chat stays still. */
export function FlowingContent({ text, atOnce = false, ref }: { text: string; atOnce?: boolean; ref?: Ref<FlowHandle> }) {
  const [shown, setShown] = useState({ text: "", fresh: 0 });
  const target = useRef(text), flow = useRef(still), complete = useRef(false), done = useRef<(() => void) | null>(null), seen = useRef("");
  target.current = text;
  // Checked and replaced: the wrong words must not linger, and the right ones are complete already.
  if (atOnce || !text.startsWith(seen.current)) { flow.current = { position: text.length, speed: 0 }; seen.current = text; }

  useImperativeHandle(ref, () => ({
    // Until everything is visible, but never long: the finished answer is already there.
    finish: () => new Promise<void>(resolve => {
      if (calm() || seen.current === target.current) return resolve();
      complete.current = true;
      const timer = setTimeout(resolve, 900);
      done.current = () => { clearTimeout(timer); resolve(); };
    }),
  }), []);

  useEffect(() => {
    let frame = 0, last = performance.now();
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const now = performance.now();
      // Thirty steps a second look even. A very long answer gets fewer, each one costs more.
      if (now - last < (target.current.length > 8000 ? 95 : 31)) return;
      const goal = target.current;
      flow.current = calm() ? { position: goal.length, speed: 0 } : advance(flow.current, goal.length, (now - last) / 1000, complete.current);
      last = now;
      seen.current = beginning(goal, flow.current.position);
      const next = { text: seen.current, fresh: fresh(flow.current) };
      setShown(before => before.text === next.text && before.fresh === next.fresh ? before : next);
      if (seen.current === goal) { done.current?.(); done.current = null; }
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); done.current?.(); };
  }, []);

  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fadeIn(box.current, shown.fresh), [shown]);

  const visible = text.startsWith(shown.text) && !atOnce ? shown.text : text;
  return <div ref={box}>{visible && <ChatContent text={atOnce ? text : tidied(visible)} />}</div>;
}
