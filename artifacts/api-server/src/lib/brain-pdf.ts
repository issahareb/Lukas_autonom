// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libBrainPdfMessages as localizedCopy } from "../locales/de";
import type { Gehirn as Brain, Kante as Edge, Knoten as Nodes } from "./brain";

type ExportNodes = { knoten: Nodes; tiefe: number };

const PAGES_WIDTH = 595;
const PAGES_HEIGHT = 842;
const RAND_X = 48;
const START_Y = 794;
const LINE_HEIGHT = 13;
const LINES_PRO_PAGE = 54;

function asciiFileName(s: string): string {
  const clean = s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9äöüÄÖÜß _.-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
  return (clean || "thema").replace(/\s+/g, "-");
}

function pdfText(s: string): string {
  return String(s ?? "")
    .replace(/\r/g, "")
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/→/g, "->")
    .replace(/←/g, "<-")
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, "?");
}

function lineBreak(text: string, width = 88): string[] {
  const outValue: string[] = [];
  for (const raw of pdfText(text).split("\n")) {
    const lineValue = raw.trimEnd();
    if (!lineValue) {
      outValue.push("");
      continue;
    }
    let rest = lineValue;
    while (rest.length > width) {
      let pos = rest.lastIndexOf(" ", width);
      if (pos < Math.floor(width * 0.55)) pos = width;
      outValue.push(rest.slice(0, pos).trimEnd());
      rest = rest.slice(pos).trimStart();
    }
    outValue.push(rest);
  }
  return outValue;
}

function escapePdfLiteralBytes(s: string): Buffer {
  const src = Buffer.from(pdfText(s), "latin1");
  const out: number[] = [];
  for (const b of src) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c, b);
    else if (b === 0x0a || b === 0x0d) out.push(0x20);
    else out.push(b);
  }
  return Buffer.from(out);
}

function contentStream(lines: string[]): Buffer {
  const parts: Buffer[] = [
    Buffer.from(`BT\n/F1 10 Tf\n${RAND_X} ${START_Y} Td\n${LINE_HEIGHT} TL\n`, "ascii"),
  ];
  for (const line of lines) {
    parts.push(Buffer.from("(", "ascii"));
    parts.push(escapePdfLiteralBytes(line));
    parts.push(Buffer.from(") Tj\nT*\n", "ascii"));
  }
  parts.push(Buffer.from("ET\n", "ascii"));
  return Buffer.concat(parts);
}

function object(id: number, body: Buffer | string): Buffer {
  const content = typeof body === "string" ? Buffer.from(body, "ascii") : body;
  return Buffer.concat([
    Buffer.from(`${id} 0 obj\n`, "ascii"),
    content,
    Buffer.from("\nendobj\n", "ascii"),
  ]);
}

function pdfOffPages(pages: string[][]): Buffer {
  const pageIds = pages.map((_, i) => 4 + i * 2);
  const objs: Buffer[] = [];
  objs.push(object(1, "<< /Type /Catalog /Pages 2 0 R >>"));
  objs.push(
    object(
      2,
      `<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`,
    ),
  );
  objs.push(object(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"));

  pages.forEach((lines, i) => {
    const pageId = 4 + i * 2;
    const streamId = pageId + 1;
    const stream = contentStream(lines);
    objs.push(
      object(
        pageId,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGES_WIDTH} ${PAGES_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`,
      ),
    );
    objs.push(
      object(
        streamId,
        Buffer.concat([
          Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, "ascii"),
          stream,
          Buffer.from("endstream", "ascii"),
        ]),
      ),
    );
  });

  const header = Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1");
  const offsets: number[] = [0];
  let pos = header.length;
  for (const o of objs) {
    offsets.push(pos);
    pos += o.length;
  }
  const xrefPos = pos;
  const xref = [
    `xref\n0 ${objs.length + 1}\n`,
    "0000000000 65535 f \n",
    ...offsets.slice(1).map((off) => `${String(off).padStart(10, "0")} 00000 n \n`),
  ].join("");
  const trailer = `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.concat([header, ...objs, Buffer.from(xref + trailer, "ascii")]);
}

function collect(g: Brain, startId: string): ExportNodes[] {
  const index = new Map(g.knoten.map((k) => [k.id, k]));
  const root = index.get(startId);
  if (!root) throw new Error(localizedCopy.collectEntryNotFound);

  // A theme export is deliberately NOT a graph crawl, but a common word like "workflow", "video" or
  // "project" connects almost all of the memory after a few jumps. For "everything on this subject"
  // the stable limit is: the selected node plus ALL the nodes stored directly on it.
  const direct = new Set<string>();
  for (const e of g.kanten) {
    if (e.von === startId && e.nach !== "lukas") direct.add(e.nach);
    if (e.nach === startId && e.von !== "lukas") direct.add(e.von);
  }

  return [
    { knoten: root, tiefe: 0 },
    ...[...direct]
      .map((id) => index.get(id))
      .filter((k): k is Nodes => Boolean(k))
      .sort(
        (a, b) =>
          b.gewicht - a.gewicht ||
          a.titel.localeCompare(b.titel, "de"),
      )
      .map((nodes) => ({ knoten: nodes, tiefe: 1 })),
  ];
}

function connectionsFrom(g: Brain, id: string): string[] {
  const index = new Map(g.knoten.map((k) => [k.id, k]));
  const outValue: string[] = [];
  for (const e of g.kanten) {
    if (e.von === id) {
      const goal = index.get(e.nach);
      if (goal && goal.id !== "lukas")
        outValue.push(`${e.art} -> ${goal.titel}`);
    } else if (e.nach === id) {
      const source = index.get(e.von);
      if (source && source.id !== "lukas")
        outValue.push(`${source.titel} -> ${e.art}`);
    }
  }
  return outValue;
}
function edgesInExcerpt(g: Brain, ids: Set<string>): Edge[] {
  return g.kanten.filter((e) => ids.has(e.von) && ids.has(e.nach));
}

function nodesBlock(g: Brain, k: Nodes, depth: number): string[] {
  const out = [
    `${depth === 0 ? "HAUPTEINTRAG" : localizedCopy.outNodesBlockRelatedEntryLevel(`${depth}`)}`,
    k.titel,
    `Typ: ${k.art}`,
  ];
  if (k.text.trim()) out.push("", ...lineBreak(k.text));
  const meta = Object.entries(k.daten);
  if (meta.length) {
    out.push("", "Details:");
    for (const [key, value] of meta) out.push(...lineBreak(`- ${key}: ${String(value)}`));
  }
  const references = connectionsFrom(g, k.id);
  if (references.length) {
    out.push("", "Direkte Verbindungen dieses Eintrags:");
    for (const reference of references) out.push(...lineBreak(`- ${reference}`));
  }
  out.push("");
  return out;
}

function topicsPdf(g: Brain, startId: string): {
  pdf: Buffer;
  dateiname: string;
  knoten: number;
  kanten: number;
} {
  const excerpt = collect(g, startId);
  const root = excerpt[0].knoten;
  const ids = new Set(excerpt.map((x) => x.knoten.id));
  const edges = edgesInExcerpt(g, ids);
  const index = new Map(g.knoten.map((k) => [k.id, k]));

  const lines: string[] = [
    "LUKAS GEDAECHTNIS / THEMENEXPORT",
    root.titel,
    `Stand: ${g.stand}`,
    `Enthalten: ${excerpt.length} Eintraege · ${edges.length} Verbindungen`,
    localizedCopy.linesTopicsPdfScopeSelectedTopicAllEntries,
    "",
    ...nodesBlock(g, root, 0),
    localizedCopy.linesTopicsPdfExtractRelations,
  ];

  if (!edges.length) lines.push(localizedCopy.topicsPdfNoStoredConnections);
  for (const e of edges) {
    const sourceValue = index.get(e.von)?.titel ?? e.von;
    const after = index.get(e.nach)?.titel ?? e.nach;
    lines.push(...lineBreak(`- ${sourceValue} --[${e.art}]--> ${after}`));
  }
  lines.push("");

  for (const item of excerpt.slice(1)) lines.push(...nodesBlock(g, item.knoten, item.tiefe));

  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += LINES_PRO_PAGE)
    pages.push(lines.slice(i, i + LINES_PRO_PAGE));
  if (!pages.length) pages.push(["LUKAS GEDAECHTNIS"]);

  return {
    pdf: pdfOffPages(pages),
    dateiname: `lukas-${asciiFileName(root.titel)}-${g.stand.slice(0, 10)}.pdf`,
    knoten: excerpt.length,
    kanten: edges.length,
  };
}

// Preserve the existing module API for consumers.
export { topicsPdf as themenPdf };
