// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { CSSProperties, ReactNode } from "react";
import type { AgentColour } from "@workspace/api-client-react";
import { LukasAvatar } from "@/components/lukas-avatar";
import { agentLook, type AgentLook } from "@/lib/agent-look";
import { AGENT_LIGHT } from "@/lib/agents";

const DARK = "#171917", METAL = "#8f938f";
/** Everything is drawn into 80 by 80. `top`, `left`: where the housing ends. `gap`: half the distance of the eyes. */
const SHELL: Record<AgentLook["shell"], { body: string; visor: string; top: number; left: number; gap: number; y: number }> = {
  ball:    { body: "M40 15a28 28 0 1 1 0 56a28 28 0 1 1 0-56Z", visor: "M34 28H46a15 15 0 0 1 0 31H34a15 15 0 0 1 0-31Z", top: 15, left: 12, gap: 10, y: 41 },
  monitor: { body: "M15 18H65a6 6 0 0 1 6 6V62a6 6 0 0 1-6 6H15a6 6 0 0 1-6-6V24a6 6 0 0 1 6-6Z", visor: "M18 24H62a3 3 0 0 1 3 3V57a3 3 0 0 1-3 3H18a3 3 0 0 1-3-3V27a3 3 0 0 1 3-3Z", top: 18, left: 9, gap: 11, y: 39 },
  dome:    { body: "M11 66V44a29 28 0 0 1 58 0V66a5 5 0 0 1-5 5H16a5 5 0 0 1-5-5Z", visor: "M27 33H53a10 10 0 0 1 10 10V51a10 10 0 0 1-10 10H27a10 10 0 0 1-10-10V43a10 10 0 0 1 10-10Z", top: 16, left: 11, gap: 11, y: 44 },
  hexagon: { body: "M27 16H53a5 5 0 0 1 4.3 2.4L70 40a6 6 0 0 1 0 6L57.3 67.6A5 5 0 0 1 53 70H27a5 5 0 0 1-4.3-2.4L10 46a6 6 0 0 1 0-6L22.7 18.4A5 5 0 0 1 27 16Z", visor: "M27 28H53L62 43 53 59H27L18 43Z", top: 16, left: 10, gap: 10, y: 41 },
  capsule: { body: "M40 14a22 22 0 0 1 22 22V50a22 22 0 0 1-44 0V36a22 22 0 0 1 22-22Z", visor: "M40 23a16 16 0 0 1 16 16V48a16 16 0 0 1-32 0V39a16 16 0 0 1 16-16Z", top: 14, left: 18, gap: 8, y: 39 },
  wide:    { body: "M20 24H60a15 15 0 0 1 15 15V50a15 15 0 0 1-15 15H20A15 15 0 0 1 5 50V39A15 15 0 0 1 20 24Z", visor: "M22 30H58a10 10 0 0 1 10 10V49a10 10 0 0 1-10 10H22a10 10 0 0 1-10-10V40a10 10 0 0 1 10-10Z", top: 24, left: 5, gap: 13, y: 42 },
  bucket:  { body: "M20 18H60a5 5 0 0 1 5 4L72 64a5 5 0 0 1-5 6H13a5 5 0 0 1-5-6L15 22a5 5 0 0 1 5-4Z", visor: "M24 27H56a4 4 0 0 1 4 3.5L63 56a4 4 0 0 1-4 4.5H21A4 4 0 0 1 17 56L20 30.5A4 4 0 0 1 24 27Z", top: 18, left: 11, gap: 10, y: 40 },
  egg:     { body: "M40 11C55 11 67 30 67 47S55 71 40 71 13 64 13 47 25 11 40 11Z", visor: "M40 27C50 27 60 36 60 46S52 61 40 61 20 56 20 46 30 27 40 27Z", top: 11, left: 14, gap: 9, y: 43 },
};
const line = { fill: "none", stroke: "var(--robot-accent)", strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const light = "var(--robot-accent)";

function eyes(kind: AgentLook["eyes"], x: number, y: number): ReactNode {
  const both = (draw: (cx: number, side: number) => ReactNode) => <>{[-1, 1].map(side => <g key={side}>{draw(40 + side * x, side)}</g>)}</>;
  switch (kind) {
    case "dots": return both(cx => <circle cx={cx} cy={y} r="5" fill={light} />);
    case "squares": return both(cx => <rect x={cx - 4.8} y={y - 4.8} width="9.6" height="9.6" rx="2" fill={light} />);
    case "bars": return both(cx => <rect x={cx - 2.7} y={y - 7} width="5.4" height="14" rx="2.7" fill={light} />);
    case "lens": return <><circle cx="40" cy={y} r="10" {...line} /><circle cx="40" cy={y} r="4.6" fill={light} /><circle cx="37" cy={y - 3.5} r="1.5" fill="#fff" /></>;
    case "glasses": return <>{both(cx => <><circle cx={cx} cy={y} r="7.6" {...line} strokeWidth="2.6" /><circle cx={cx} cy={y} r="2.9" fill={light} /></>)}<path d={`M${40 - x + 7.6} ${y - 1}H${40 + x - 7.6}`} {...line} strokeWidth="2.4" /></>;
    case "arcs": return both(cx => <path d={`M${cx - 5.5} ${y + 3}q5.5-9 11 0`} {...line} strokeWidth="3.4" />);
    case "half": return both((cx, side) => <><path d={`M${cx - 5.6} ${y - 1}h11.2a5.6 5.6 0 0 1-11.2 0Z`} fill={light} /><path d={`M${cx - 6} ${y - (side < 0 ? 5 : 8)}h12`} {...line} strokeWidth="2.4" /></>);
    case "scan": return <><rect x={40 - x - 5} y={y - 3.2} width={2 * x + 10} height="6.4" rx="3.2" fill={light} opacity=".45" /><circle cx={40 + x - 5} cy={y} r="4.4" fill={light} /></>;
    case "prompt": return <path d={`M${40 - x - 4} ${y - 6}l7 6-7 6M${40 + x - 6} ${y + 6}h11`} {...line} strokeWidth="3.6" />;
    case "chart": return <>{[7, 12, 9, 16].map((height, i) => <rect key={i} x={40 - x - 3 + i * (2 * x + 1) / 3} y={y + 7 - height} width="5" height={height} rx="1.6" fill={light} />)}</>;
  }
}

function mouth(kind: AgentLook["mouth"], y: number): ReactNode {
  switch (kind) {
    case "smile": return <path d={`M34 ${y - 1}q6 6 12 0`} {...line} strokeWidth="2.8" />;
    case "line": return <path d={`M35 ${y + 1}l10-1.5`} {...line} strokeWidth="2.6" />;
    case "grille": return <path d={`M34 ${y - 2}v4M38 ${y - 2}v4M42 ${y - 2}v4M46 ${y - 2}v4`} {...line} strokeWidth="2" />;
    case "round": return <ellipse cx="40" cy={y} rx="2.8" ry="3.2" {...line} strokeWidth="2.2" />;
    case "leds": return <>{[32, 37.3, 42.7, 48].map((x, i) => <circle key={x} cx={x} cy={y + 1} r="1.7" fill={light} opacity={i === 3 ? .35 : 1} />)}</>;
    case "moustache": return <path d={`M40 ${y - 1}c-3-3.5-8-2-10 2.5 4 1.5 8 .8 10-1.2 2 2 6 2.7 10 1.2-2-4.5-7-6-10-2.5Z`} fill={light} />;
    case "slot": return <rect x="32" y={y - 1.5} width="16" height="4.4" rx="2.2" fill={light} opacity=".75" />;
  }
}

function top(kind: AgentLook["top"], y: number): ReactNode {
  const stick = { stroke: METAL, strokeWidth: 2.6, strokeLinecap: "round" } as const;
  switch (kind) {
    case "ball": return <><path d={`M40 ${y + 2}V${y - 7}`} {...stick} /><circle cx="40" cy={y - 8} r="3.8" fill={light} /></>;
    case "twin": return <><path d={`M31 ${y + 3}L25 ${y - 7}M49 ${y + 3}L55 ${y - 7}`} {...stick} /><circle cx="25" cy={y - 7} r="3" fill={light} /><circle cx="55" cy={y - 7} r="3" fill={light} /></>;
    case "bulb": return <><circle cx="40" cy={y - 4} r="6" fill={light} /><path d={`M38 ${y - 2}l2-3 2 3`} fill="none" stroke={DARK} strokeWidth="1.2" /><rect x="36.5" y={y + 1} width="7" height="4" rx="1.5" fill={METAL} /></>;
    case "propeller": return <><path d={`M40 ${y + 2}V${y - 6}`} {...stick} /><ellipse cx="31" cy={y - 6} rx="9" ry="2.6" fill={light} /><ellipse cx="49" cy={y - 6} rx="9" ry="2.6" fill={light} opacity=".6" /></>;
    case "dish": return <><path d={`M44 ${y + 3}L48 ${y - 3}`} {...stick} /><path d={`M41 ${y - 9}a9 9 0 0 0 14 8Z`} fill={light} /><path d={`M48 ${y - 5}l5-5`} {...stick} strokeWidth="1.8" /></>;
    case "crest": return <path d={`M30 ${y + 3}q1-9 9-10 10 0 12 10Z`} fill={light} />;
    case "helmet": return <><path d={`M14 ${y + 15}a26 22 0 0 1 52 0Z`} fill={light} /><path d={`M36 ${y - 7}h8v14h-8Z`} fill="#fff" opacity=".45" /><rect x="8" y={y + 12.5} width="64" height="5" rx="2.5" fill={light} /><path d={`M8 ${y + 17}h64`} stroke="#000" strokeOpacity=".16" strokeWidth="1.5" /></>;
    case "pencil": return <g transform={`rotate(38 58 ${y})`}><rect x="54.5" y={y - 11} width="7" height="18" fill={light} /><path d={`M54.5 ${y + 7}h7L58 ${y + 14}Z`} fill="#f1dcb8" /><rect x="54.5" y={y - 14} width="7" height="4" rx="1.5" fill={METAL} /></g>;
    case "lamp": return <><path d={`M21 ${y + 9}q19-9 38 0`} fill="none" stroke={DARK} strokeWidth="3.6" /><circle cx="40" cy={y + 4} r="6" fill={METAL} /><circle cx="40" cy={y + 4} r="3.8" fill={light} /></>;
    case "none": return null;
  }
}

function sides(kind: AgentLook["side"], x: number, y: number, roof: number): ReactNode {
  const both = (draw: (at: number, out: number) => ReactNode) => <><g>{draw(x, -1)}</g><g>{draw(80 - x, 1)}</g></>;
  switch (kind) {
    case "knobs": return both((at, out) => <rect x={at + (out < 0 ? -5 : -3)} y={y - 8} width="8" height="17" rx="4" fill={METAL} />);
    case "discs": return both(at => <><circle cx={at} cy={y} r="6.5" fill={METAL} /><circle cx={at} cy={y} r="3" fill={light} /></>);
    case "headphones": return <><path d={`M${x} ${y}C${x - 1} ${roof - 8} ${81 - x} ${roof - 8} ${80 - x} ${y}`} fill="none" stroke={DARK} strokeWidth="4" />{both(at => <rect x={at - 5} y={y - 9} width="10" height="19" rx="5" fill={DARK} />)}</>;
    case "bolts": return both((at, out) => <path d={`M${at} ${y}h${out * 5}m0-4v8`} stroke={METAL} strokeWidth="4" strokeLinecap="round" />);
    case "fins": return both((at, out) => <path d={`M${at - out * 2} ${y - 9}l${out * 9} 9 ${-out * 9} 9Z`} fill={light} opacity=".85" />);
    case "none": return null;
  }
}

/** A small helper with a housing, eyes and extras of his own. */
export function AgentRobot({ look }: { look: AgentLook }) {
  const shell = SHELL[look.shell], helmet = look.top === "helmet", phones = look.side === "headphones";
  return <svg viewBox="0 0 80 80" fill="none" aria-hidden="true" focusable="false">
    {!helmet && top(look.top, shell.top)}
    {!phones && sides(look.side, shell.left, shell.y + 3, shell.top)}
    <path d={shell.body} fill={look.coat} stroke="#000" strokeOpacity=".09" strokeWidth="1.5" />
    <path d={shell.visor} fill={DARK} />
    <g className="agent-augen">{eyes(look.eyes, shell.gap, shell.y)}</g>
    {mouth(look.mouth, shell.y + 13)}
    {/* The brim ends above the eyes on every housing. */}
    {helmet && top("helmet", Math.min(shell.top, shell.y - 26))}
    {look.top === "lamp" && top("lamp", shell.top)}
    {phones && sides("headphones", shell.left, shell.y + 3, shell.top)}
  </svg>;
}

/** Lukas keeps his own head. Every other one is recognised by more than a colour. */
export const AgentFace = ({ id, colour, className = "" }: { id: string; colour?: AgentColour; className?: string }) =>
  <span className={"agent-gesicht " + className} style={{ "--robot-accent": AGENT_LIGHT[colour ?? "eis"] ?? AGENT_LIGHT.eis } as CSSProperties}>
    {id === "lukas" ? <LukasAvatar expression="happy" /> : <AgentRobot look={agentLook(id)} />}
  </span>;
