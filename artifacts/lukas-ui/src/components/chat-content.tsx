// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { ChatFigure, FigureComing } from "@/components/chat-figure";
import { figureLanguages, readFigure } from "@/lib/chat-figures";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/** The last block of code has no end yet: the answer is still being written. */
const Writing = createContext("");

// They stand outside, so that a redraw keeps what is on the screen. A slider would jump back otherwise.
const components: Components = {
  a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
  img: ({ alt, src }) => <Picture alt={alt} src={src} />,
  table: ({ children }) => <Table>{children}</Table>,
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h3>{children}</h3>,
  pre: ({ children }) => <Code>{children}</Code>,
};

function Picture({ alt, src }: { alt?: string; src?: unknown }) {
  const t = useT();
  return <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer">{alt || t("Open image")}</a>;
}
function Table({ children }: { children: ReactNode }) {
  const t = useT();
  return <div className="chat-table-scroll" tabIndex={0} aria-label={t("Scroll table horizontally")}><table>{children}</table></div>;
}
function Code({ children }: { children: ReactNode }) {
  const unfinished = useContext(Writing);
  const { className = "", children: inside } = (children as ReactElement<{ className?: string; children?: ReactNode }> | undefined)?.props ?? {};
  const language = figureLanguages.find(name => className.split(" ").includes("language-" + name)), source = typeof inside === "string" ? inside.trim() : "";
  const figure = useMemo(() => language ? readFigure(language, source) : null, [language, source]);
  if (figure) return <ChatFigure figure={figure} />;
  if (language && unfinished && unfinished.endsWith(source)) return <FigureComing />;
  return <pre>{children}</pre>;
}

/** Render model text as readable content, without executing HTML or loading remote images. */
export function ChatContent({ text }: { text: string }) {
  const open = (text.match(/^\s*(?:```|~~~)/gm)?.length ?? 0) % 2 === 1;
  return <div className="chat-rich-text"><Writing value={open ? text.trim() : ""}>
    <Markdown remarkPlugins={[remarkGfm]} skipHtml components={components}>{text}</Markdown>
  </Writing></div>;
}
