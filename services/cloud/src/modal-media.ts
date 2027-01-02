// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { extname } from "node:path";
import { rasterInfo } from "@workspace/lukas-core/agent/raster";
import { readType } from "./files";

// Keep JSON + base64 comfortably below the 2 MiB limit for regional routing.
export const MODAL_MEDIA_BYTES = 1_400_000;
export type Extraction = "whisper" | "ocr";
type Upload = Pick<Express.Multer.File, "originalname" | "mimetype" | "buffer" | "size">;

/** Container checks at admission. The worker must also verify the streams,
 * duration, dimensions and page count before decoding arbitrary input. */
function audioType(name: string, declared: string, data: Buffer) {
  if (data.length < 16) return;
  const type = declared.toLowerCase().split(";", 1)[0].trim();
  const matches = (...types: string[]) => !type || type === "application/octet-stream" || types.includes(type);
  switch (extname(name).toLowerCase()) {
    case ".wav":
      if (matches("audio/wav", "audio/x-wav", "audio/wave") && data.length >= 44 &&
          data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WAVE" &&
          data.readUInt32LE(4) + 8 === data.length) return "audio/wav";
      break;
    case ".mp3": {
      if (!matches("audio/mpeg", "audio/mp3")) return;
      let offset = 0;
      if (data.toString("latin1", 0, 3) === "ID3") {
        const length = data.subarray(6, 10);
        if (length.some(n => n > 127)) return;
        offset = 10 + length.reduce((n, b) => 128 * n + b, 0);
      }
      if (offset + 4 <= data.length && data[offset] === 255 &&
          (data[offset + 1] & 0xe6) === 0xe2) return "audio/mpeg";
      break;
    }
    case ".m4a":
      if (matches("audio/mp4", "audio/x-m4a", "audio/m4a") && data.toString("latin1", 4, 8) === "ftyp" &&
          data.readUInt32BE(0) <= data.length && data.includes("soun") && !data.includes("vide")) return "audio/mp4";
      break;
    case ".webm":
      if (matches("audio/webm") && data.readUInt32BE(0) === 0x1a45dfa3 &&
          data.subarray(0, 256).includes("webm") && (data.includes("A_OPUS") || data.includes("A_VORBIS"))) return "audio/webm";
  }
  return;
}

export function extractionInput(operation: Extraction, file: Upload) {
  const { originalname, mimetype, buffer, size } = file;
  if (!size || size > MODAL_MEDIA_BYTES || size !== buffer.length) return;
  const mime = operation === "whisper" ? audioType(originalname, mimetype, buffer) : readType(originalname, mimetype, buffer);
  if (!mime) return;
  if (operation === "ocr" && mime !== "application/pdf") {
    if (mime !== "image/png" && mime !== "image/jpeg") return;
    const raster = rasterInfo(buffer);
    if (!raster || raster.width * raster.height > 12_000_000) return;
  }
  // Never send the filename, account, conversation, or a customer-supplied URL.
  return { mime, data: buffer.toString("base64") };
}

/** Only this attachment can enter storage and normal model context. No
 * source bytes, generated filenames or worker-supplied metadata are used. */
export function extractionFile(operation: Extraction, output: unknown): Upload | undefined {
  if (typeof output !== "string" || output.length > 16_000 || !output.trim() || output.includes("\0")) return;
  const buffer = Buffer.from(output, "utf8");
  return { originalname: operation === "whisper" ? "Transcript.txt" : "OCR.txt", mimetype: "text/plain", buffer, size: buffer.length };
}
