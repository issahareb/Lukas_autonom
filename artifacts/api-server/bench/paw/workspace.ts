// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { calendarFile } from "@workspace/lukas-core/agent/calendar-file";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileProblem } from "@workspace/lukas-core/agent/file-validation";
import { serializeData } from "@workspace/lukas-core/agent/serialize-data";
import type OpenAI from "openai";

const limit = 64 * 1024;
export const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  ["list_dir", "List a workspace directory. Use . for the root."],
  ["read_file", "Read a UTF-8 workspace file up to 64 KiB."],
  ["write_file", "Save and verify a UTF-8 workspace file up to 64 KiB."],
].map(([name, description]) => ({
  type: "function",
  function: {
    name: name!, description,
    parameters: {
      type: "object", additionalProperties: false,
      properties: name === "write_file"
        ? { path: { type: "string" }, content: { type: "string" } }
        : { path: { type: "string" } },
      required: name === "write_file" ? ["path", "content"] : ["path"],
    },
  },
}));

tools.push(
  { type: "function", function: {
    name: "write_calendar",
    description: "Save a single event as an iCalendar .ics file. No invitations are sent. Use ISO 8601 times with Z or numeric offset. Include only supplied details.",
    parameters: { type: "object", properties: {
      path: { type: "string" }, title: { type: "string" },
      start: { type: "string" }, end: { type: "string" },
      timeZone: { type: "string",description:"Optional IANA wall-clock constraint. The offset must match at each endpoint." },
      attendees: { type: "array", items: { type: "string", format: "email" } },
      location: { type: "string" }, description: { type: "string" },
    }, required: ["path", "title", "start"], additionalProperties: false },
  } },
  { type: "function", function: {
    name: "write_data",
    description: "Write JSON, JSONL, CSV or TSV. Pass native values, preserving numbers and booleans. JSON object = unwrapped object, JSON array = list, JSONL = list of objects, table = list of rows of cells including header.",
    parameters: { type: "object", properties: {
      path: { type: "string" }, data: { anyOf: [{ type: "object" }, { type: "array", items: {} }] },
    }, required: ["path", "data"], additionalProperties: false },
  } },
  { type: "function", function: {
    name: "copy_file",
    description: "Copy a UTF-8 workspace file byte-for-byte to another workspace path.",
    parameters: { type: "object", properties: {
      source: { type: "string" }, path: { type: "string" },
    }, required: ["source", "path"], additionalProperties: false },
  } },
);

// Keep the base tools available even when the requested format is implicit.
// Extra schemas consume context and can misdirect small models to unsupported formats.
export function workspaceTools(request: string) {
  // Plain JSON is already supported by write_file. Extra schema options
  // caused changes in the top-level type during local evaluation.
  const calendar = /\b(?:ics|ical|icalendar|calendar|kalender)\b/i.test(request);
  const structured = /\b(?:jsonl|ndjson|csv|tsv)\b/i.test(request);
  const copy = /\b(?:copy|duplicate|clone|duplizier\w*|kopie\w*|kopier\w*)\b/i.test(request);
  return tools.filter(tool => {
    if (tool.type !== "function") return false;
    if (tool.function.name === "write_calendar") return calendar;
    if (tool.function.name === "write_data") return structured;
    if (tool.function.name === "copy_file") return copy;
    return true;
  });
}

// Requires a fresh private directory and exclusive access. No shell, external
// writers or untrusted processes may share this file broker's workspace.
export function fileBroker(root: string) {
  const files = new Set<string>();
  // Only deterministic format failures are memoized. File availability and
  // permissions can change between calls and must always be checked again.
  const rejected = new Map<string, string>();
  let total = 0;
  let queue = Promise.resolve();
  async function read(path: string) {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.nlink !== 1 || info.size > limit) throw Error();
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.readFile());
    } finally {
      await file.close();
    }
  }

  async function operate(name: string, args: Record<string, unknown>): Promise<string> {
    const { path } = args;
    if (name === "write_calendar") {
      const { path: destination, ...event } = args;
      if (typeof destination !== "string" || !/\.ics$/i.test(destination))
        return "Error: expected an .ics destination. File unchanged.";
      let content: string;
      try { content = calendarFile(event); }
      catch { return "Error: invalid event. Check title, dates, offsets, end after start and attendee email addresses. File unchanged."; }
      return operate("write_file", { path, content });
    }
    if (name === "write_data" || name === "copy_file") {
      if (typeof path !== "string" || Object.keys(args).length !== 2) throw Error();
      let content: string;
      if (name === "copy_file") {
        if (typeof args.source !== "string" || path === args.source) throw Error();
        // Keep both operations inside one queue slot. A failed read must
        // throw before the destination is touched, never copy an error string.
        content = await operate("read_file", { path: args.source });
      } else {
        try { content = serializeData(path, args.data); }
        catch { return "Error: expected JSON data or an array of equal-width table rows. File unchanged."; }
      }
      return operate("write_file", { path, content });
    }
    const { content } = args;
    const writing = name === "write_file";
    if (typeof path !== "string" || path.length > 512 || /[\\\x00-\x1f]/.test(path) ||
        Object.keys(args).length !== (writing ? 2 : 1)) throw Error();
    const parts = path === "." && name === "list_dir" ? [] : path.split("/");
    if (parts.length > 16 || parts.some(p => !p || p === "." || p === "..")) throw Error();
    let bytes = 0;
    if (writing) {
      if (typeof content !== "string") throw Error();
      bytes = Buffer.byteLength(content);
      if (bytes > limit || total + bytes > 2 * 1024 * 1024 || (files.size >= 128 && !files.has(path))) throw Error();
      const fingerprint = createHash("sha256").update(path).update("\0").update(content).digest("hex");
      const previous = rejected.get(fingerprint);
      if (previous) return "Error: identical invalid content blocked. " + previous +
        ". Change the content or report the unresolved issue.";
      const problem = fileProblem(path, content);
      if (problem) {
        if (rejected.size >= 128) rejected.delete(rejected.keys().next().value!);
        rejected.set(fingerprint, problem);
        return "Error: " + problem + ". File unchanged. Correct the content and retry.";
      }
    }
    let dir = root;
    for (const component of parts.slice(0, -1)) {
      dir = join(dir, component);
      if (writing) {
        try { await mkdir(dir, { mode: 0o700 }); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      }
      if (!(await lstat(dir)).isDirectory()) throw Error();
    }
    const target = join(root, path);
    if (name === "list_dir") {
      if (!(await lstat(target)).isDirectory()) throw Error();
      const names = (await readdir(target)).sort();
      if (path === "." && !names.length) return JSON.stringify({
        entries: [], total: 0,
        note: "Empty workspace. There are no input files. Create requested outputs with a write tool using relative paths. Do not invent missing source data.",
      });
      return JSON.stringify({ entries: names.slice(0, 250), total: names.length });
    }
    if (name === "read_file") return await read(target);
    if (!writing || typeof content !== "string") throw Error();
    const tmp = join(dir, ".pending-" + randomUUID());
    const handle = await open(tmp, "wx", 0o600);
    try {
      try { await handle.writeFile(content); } finally { await handle.close(); }
      if (await read(tmp) !== content) throw Error();
      await rename(tmp, target);
      files.add(path);
      total += bytes;
      return "File saved: " + path;
    } finally {
      await rm(tmp, { force: true });
    }
  }

  return {
    files,
    execute(name: string, args: Record<string, unknown>) {
      const result = queue.then(() => operate(name, args)).catch(() =>
        "Error: unsupported operation, invalid path, unavailable file or workspace limit");
      queue = result.then(() => {});
      return result;
    },
  };
}
