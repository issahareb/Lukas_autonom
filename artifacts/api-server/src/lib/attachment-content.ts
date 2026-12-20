// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { extname } from "node:path";
import { rasterInfo } from "@workspace/lukas-core/agent/raster";

const expected = new Map(Object.entries({
  png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", gif:"image/gif", webp:"image/webp",
  heif:"image/heif", heic:"image/heic", avif:"image/avif", bmp:"image/bmp", svg:"image/svg+xml",
  pdf:"application/pdf", txt:"text/plain", md:"text/markdown", csv:"text/csv", tsv:"text/tab-separated-values",
  json:"application/json", ics:"text/calendar", html:"text/html", yaml:"text/yaml", yml:"text/yaml",
  log:"text/plain", mp4:"video/mp4", mov:"video/quicktime", webm:"video/webm", avi:"video/x-msvideo",
  mkv:"video/x-matroska", m4v:"video/x-m4v"
}));
const rasterTypes = new Set(["image/png","image/jpeg","image/gif","image/webp"]);
const photos = new Set(["image/heif","image/heic","image/avif","image/heic-sequence","image/heif-sequence"]);
const textType = (type:string) => type.startsWith("text/") || type==="application/json";
const invalid = () => { throw Error("The file contents do not match the file type or size."); };

// An upload can be a broken document that the user wants fixed. Check only
// transfer integrity and format boundaries here, not the document's semantics.
export function attachmentContent(name:string, declared:string, b:Buffer):string {
  const hint = expected.get(extname(name).slice(1).toLowerCase());
  if (!name.trim() || name.length>300 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name)) return invalid();
  const normalized = declared.toLowerCase().split(";",1)[0].trim().replace(/^image\/(?:jpg|pjpeg)$/,"image/jpeg");
  let type = (!normalized || normalized==="application/octet-stream") ? hint ?? "application/octet-stream" : normalized;
  if (hint && textType(hint) && type==="application/vnd.ms-excel" && hint==="text/csv") type=hint;
  if (hint && hint!==type && !(textType(type)&&textType(hint)) &&
      !(type.startsWith("video/")&&hint.startsWith("video/")) && !(photos.has(type)&&photos.has(hint))) return invalid();
  if (rasterTypes.has(type)) {
    if (rasterInfo(b)?.type !== type) return invalid();
  } else if (photos.has(type)) {
    if (b.length < 24 || b.toString("ascii",4,8)!=="ftyp" || b.readUInt32BE(0)>b.length ||
        !/(?:mif1|msf1|hei[csx]|hevc|hevx|avif|avis)/.test(b.toString("latin1",8,Math.min(96,b.readUInt32BE(0))))) return invalid();
  } else if (type==="image/bmp") {
    if (b.length<26 || b.toString("latin1",0,2)!=="BM" || b.readUInt32LE(2)>b.length) return invalid();
  } else if (type==="application/pdf") {
    if (!/%PDF-\d\.\d/.test(b.toString("latin1",0,1024)) || !/%%EOF[\s\0]*$/.test(b.toString("latin1",Math.max(0,b.length-2048)))) return invalid();
  } else if (textType(type) || type==="image/svg+xml") {
    if (b.includes(0)) return invalid();
  } else if (type.startsWith("video/")) {
    if (b.length<12 || !(b.toString("latin1",4,8)==="ftyp" ||
        ["wide","moov","mdat","free"].includes(b.toString("latin1",4,8)) ||
        b.readUInt32BE(0)===0x1a45dfa3 || (b.toString("latin1",0,4)==="RIFF" && b.toString("latin1",8,12)==="AVI ") ||
        b[0]===0x47 || (b[0]===0 && b[1]===0 && b[2]===1) || b.toString("latin1",0,4)==="OggS")) return invalid();
  }
  return type;
}

export function previewable(type:string):boolean {
  return rasterTypes.has(type) || photos.has(type) || type==="image/bmp" || type.startsWith("video/") || type==="application/pdf";
}

export function positiveId(value:unknown) {
  const n=Number(value);
  return Number.isSafeInteger(n) && String(n)===value && n>0 && n<=2147483647 ? n : undefined;
}
