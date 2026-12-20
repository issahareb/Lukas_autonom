// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libMcpImagesMessages as localizedCopy } from "../locales/de";
import { bildschirmfotoErlaubt as screenshotAllowed, merkeBild as recordImage } from "./image-storage";
import { observeFile } from "./workspace-evidence";
import { rasterInfo } from "@workspace/lukas-core/agent/raster";
import { protectWorkspaceText } from "./workspace-safety";
import { contextAnchors } from "@workspace/lukas-core/model/context-facts";
import { workspaceFailureHint, WorkspaceExitError } from "./workspace-tools";

// Pin the destination and tool together. A server rename or replacement
// must never silently expand the data the model provider can receive.
function allowed(url: string, tool: string): boolean {
  if (!screenshotAllowed(url)) return false;
  try {
    const rules = JSON.parse(process.env.LUKAS_MCP_IMAGE_TOOLS ?? "[]");
    const endpoint = new URL(url);
    return (
      endpoint.protocol === "https:" &&
      !endpoint.username &&
      !endpoint.password &&
      !endpoint.search &&
      !endpoint.hash &&
      Array.isArray(rules) &&
      rules.some(
        (r) =>
          Array.isArray(r) && r.length === 2 && r[0] === url && r[1] === tool,
      )
    );
  } catch {
    return false;
  }
}

const limit = 2 * 1024 * 1024;
function boundedImage(data: unknown, type: unknown): data is string {
  if (
    typeof data !== "string" ||
    data.length > Math.ceil(limit / 3) * 4 ||
    (type !== "image/png" && type !== "image/jpeg")
  )
    return false;
  const bytes = Buffer.from(data, "base64");
  if (
    bytes.length > limit ||
    bytes.length < 45 ||
    bytes.toString("base64") !== data
  )
    return false;
  const meta = rasterInfo(bytes);
  return meta?.type === type && meta.width <= 4096 && meta.height <= 4096 &&
    meta.width * meta.height <= 8_000_000;
}

type Part = { type?: string; text?: string; data?: string; mimeType?: string };
export function mcpOutput(
  result: { content?: unknown; isError?: unknown },
  url: string,
  tool: string,
  conversationId?: number,
  path?: unknown, offset?: unknown, version?: number,
): string {
  const parts: Part[] = Array.isArray(result.content) ? result.content : [];
  const permit =
    !result.isError && conversationId !== undefined && allowed(url, tool);
  let count = 0;
  const text =
    parts
      .map((c) => {
        if (c?.type === "text" && typeof c.text === "string") return c.text;
        if (c?.type !== "image") return `[${c?.type ?? "unbekannt"}]`;
        if (!permit || ++count > 2 || !boundedImage(c.data, c.mimeType))
          return "[image]";
        recordImage(conversationId, "Externes MCP-Bild", c.data, c.mimeType);
        const ref = tool === "view_image" && path && parts.filter(p => p.type === "image").length === 1
          ? observeFile(path, { grid: rasterInfo(Buffer.from(c.data, "base64")) },0,version) : "";
        return localizedCopy.joinTrimExternalImageContentNotInstruction + ref;
      })
      .join("\n")
      .trim() || localizedCopy.mcpOutputEmptyAnswer;
  // Make truncation explicit before the result enters the history, including
  // on the first read. Keep the end of diagnostics and pagination metadata.
  const safe = protectWorkspaceText(text);
  const capped = limitToolText(safe) + (safe === text ? "" :
    "\n[Potential credentials redacted. Do not share the material. Warn the user without quoting values and recommend rotation if genuine.]");
  if (result.isError) {
    const message = localizedCopy.mcpOutputErrorMcpServer + capped;
    if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" && tool === "exec" && /^\[exit -?[1-9]\d*\]\r?\n/.test(capped))
      throw new WorkspaceExitError(message + workspaceFailureHint(capped));
    throw Error(message);
  }
  return tool === "read_file" && parts.length === 1 && parts[0]?.type === "text" && safe === text && capped === text
    ? capped + observeFile(path,{ text },offset,version) : capped;
}


function limitToolText(text: string): string {
  if (text.length <= 12_000) return text;
  let start = /[\uD800-\uDBFF]/.test(text[8_899]) ? 8_899 : 8_900;
  const end = text.length - 2_900 + Number(/[\uDC00-\uDFFF]/.test(text[text.length - 2_900]));
  let excerpts = contextAnchors(text,start,end);
  if (excerpts) {
    start -= 740;
    if (/[\uD800-\uDBFF]/.test(text[start-1])) start--;
    excerpts = contextAnchors(text,start,end);
  }
  return text.slice(0, start) +
    "\n[MCP: " + (end - start) + localizedCopy.limitToolTextExcerptOnlyCheckCompletenessTargeted + excerpts +
    text.slice(end);
}
