// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { parseStrictJson } from "@workspace/lukas-core/agent/strict-json";
import type { Raster } from "@workspace/lukas-core/agent/raster";
import { protectWorkspaceText } from "./workspace-safety";

export const needsObservation = (task = "") =>
  /(?:coordinates?|pixels?|bounding boxes?|image|visual|photo|citation|sources?|excerpt|exact quote|verify|bild|pixel|koordinat|quelle|beleg|zitat|图像|坐标|引用|来源)/iu.test(task);

type Entry = { path: string; offset: number; text?: string; grid?: Raster };
type Scope = { rows: Map<string,Entry>; version: number; closed: boolean };
const observations = new AsyncLocalStorage<Scope>();

// Evidence is limited to this worker turn. No file path from the model is
// dereferenced by these helpers and no host filesystem access is needed.
export async function withWorkspaceEvidence<T>(task: string, run: () => Promise<T>): Promise<T> {
  if (process.env.LUKAS_ISOLATED_WORKSPACE !== "workspace" || !needsObservation(task))
    return observations.exit(run);
  const scope: Scope = { rows:new Map(), version:0, closed:false };
  try { return await observations.run(scope,run); }
  finally { scope.closed=true; scope.rows.clear(); }
}

export function evidenceVersion() { return observations.getStore()?.version; }

export function revokeWorkspaceEvidence(path?: string) {
  const scope = observations.getStore();
  if (!scope) return;
  scope.version++;
  for (const [id,row] of scope.rows) if (!path || path === row.path) scope.rows.delete(id);
}

export function observeFile(path: unknown, evidence: { text?: string; grid?: Raster }, offset: unknown=0, version=evidenceVersion()) {
  const scope = observations.getStore();
  if (!scope || scope.closed || version!==scope.version || typeof path!=="string" ||
      !path.trim() || path.length>1024 || /[\u0000-\u001f]/.test(path) || protectWorkspaceText(path)!==path ||
      typeof offset!=="number" || !Number.isSafeInteger(offset) || offset<0) return "";
  const { text, grid } = evidence;
  if (!grid && (!text || text.length>12000 || protectWorkspaceText(text)!==text)) return "";
  for (const [id,row] of scope.rows) {
    if (row.path===path && row.offset===offset && Boolean(grid)===Boolean(row.grid)) {
      if (row.text!==text || grid) revokeWorkspaceEvidence(path);
      else return " [observation "+id+" source="+JSON.stringify(path)+"]";
      break;
    }
  }
  if (scope.rows.size >= 64) scope.rows.delete(scope.rows.keys().next().value!);
  const id = randomBytes(12).toString("hex");
  scope.rows.set(id,{path,offset,text,grid});
  const dimensions = grid ? ` pixels=${grid.width}x${grid.height} encoded orientation=${grid.orientation??"unknown"}` : "";
  return ` [observation ${id} source=${JSON.stringify(path)}${dimensions}]`;
}

export const observationTool = {
  type: "function" as const,
  function: {
    name:"check_observation",
    description:"Check an exact quote or zero-based pixel x,y and optional width,height against one returned file observation. In JSON answers include observation and path with the quote or coordinates. This checks only source alignment or bounds.",
    parameters:{
      type:"object",additionalProperties:false,required:["observation","path"],
      properties:{
        observation:{type:"string"},path:{type:"string"},quote:{type:"string"},
        x:{type:"integer",minimum:0},y:{type:"integer",minimum:0},
        width:{type:"integer",minimum:1},height:{type:"integer",minimum:1},
      }
    }
  }
};

const matches = (entry: Record<string,unknown>, allowMetadata=false) => {
  const scope=observations.getStore();
  const {observation,path,quote,x,y,width,height}=entry;
  if (!scope || scope.closed || typeof observation!=="string" ||
      (!allowMetadata && Object.keys(entry).some(k=>!Object.hasOwn(observationTool.function.parameters.properties,k)))) return;
  const row=scope.rows.get(observation);
  if (!row || row.path!==path) return;
  if (quote!==undefined) {
    if (typeof quote!=="string" || !quote.trim() || !row.text?.includes(quote) ||
        [x,y,width,height].some(n=>n!==undefined)) return;
    return "quote_matched";
  }
  const grid=row.grid;
  if (grid?.orientation!==1 || typeof x!=="number" || typeof y!=="number" ||
      !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x<0 || y<0 ||
      x>=grid.width || y>=grid.height) return;
  if (width!==undefined || height!==undefined) {
    if (typeof width!=="number" || typeof height!=="number" || !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) || width<1 || height<1 || width>grid.width-x || height>grid.height-y) return;
  }
  return "within_bounds";
};

export function checkObservation(input:Record<string,unknown>) {
  const status=matches(input);
  if (!status) throw Error("Observation not confirmed. Check the original file, exact quote or pixel bounds.");
  return JSON.stringify({status,observation:input.observation,path:input.path});
}

// Inspect explicit evidence records only. Ordinary JSON and free-form text
// are outside this contract. Never infer identity, truth or object presence.
export function unconfirmedObservation(text: string): boolean {
  if (!observations.getStore() || !text.includes('"observation"')) return false;
  const payloads = /^[\s]*[\[{]/.test(text) ? [text] :
    Array.from(text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi),m=>m[1]);
  for (const body of payloads) {
    if (!body.includes('"observation"')) continue;
    try {
      const remaining=[parseStrictJson(body)];
      while (remaining.length) {
        const value=remaining.pop();
        if (!value || typeof value!=="object") continue;
        const row=value as Record<string,unknown>;
        if (Object.hasOwn(row,"observation") && ("x" in row || "y" in row || "quote" in row || "path" in row) &&
            !matches(row,true)) return true;
        for (const child of Object.values(row)) remaining.push(child);
      }
    } catch {return true;}
  }
  return false;
}
