// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { attachmentChunks, db } from "@workspace/db";
import { createHash } from "node:crypto";
import { MAX_VIDEO_BYTES } from "./media-capacity";
import { and, eq } from "drizzle-orm";
import { open } from "node:fs/promises";

export { MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES } from "./media-capacity";

export function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function checkedInline(file: {data: string; videoSha256?: string | null}) {
  if (file.videoSha256 != null && sha256(Buffer.from(file.data,"base64")) !== file.videoSha256)
    throw Error("Video integrity check failed");
  return file.data;
}
export const CHUNKED_VIDEO = "@video-chunks:1";
const block = 768 * 1024; // 1 MiB per full Base64 row
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function videoHeader(file: string) {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(96);
    const { bytesRead } = await handle.read(buffer);
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

export async function storeVideo(tx: Transaction, attachmentId: number, path: string, size: number) {
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.allocUnsafe(block);
    for (let at = 0, part = 0; at < size; at += block, part++) {
      const length = Math.min(size - at, block);
      let offset = 0;
      while (offset < length) {
        const { bytesRead } = await handle.read(buffer, offset, length - offset, at + offset);
        if (!bytesRead) throw Error("Truncated video");
        offset += bytesRead;
      }
      await tx.insert(attachmentChunks).values({ attachmentId, part, chunkSha256: sha256(buffer.subarray(0,length)), data: buffer.toString("base64", 0, length) });
    }
  } finally { await handle.close(); }
}

// A slow viewer never holds a transaction. Missing chunks terminate the stream.
export async function* videoBytes(file: {id: number; sizeBytes: number; videoSha256?: string | null}, start = 0, end = file.sizeBytes - 1) {
  if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes > MAX_VIDEO_BYTES ||
      !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= file.sizeBytes)
    throw Error("Invalid video range");
  const digest = start === 0 && end === file.sizeBytes - 1 && file.videoSha256 != null
    ? createHash("sha256") : null;
  for (let part = Math.floor(start / block); part <= Math.floor(end / block); part++) {
    const [row] = await db.select({ data: attachmentChunks.data, hash: attachmentChunks.chunkSha256 }).from(attachmentChunks)
      .where(and(eq(attachmentChunks.attachmentId, file.id), eq(attachmentChunks.part, part)));
    const bytes = row && Buffer.from(row.data, "base64");
    const at = part * block;
    if (!bytes || bytes.length !== Math.min(block, file.sizeBytes - at)) throw Error("Incomplete video");
    if ((row.hash != null && sha256(bytes) !== row.hash) ||
        (file.videoSha256 != null && row.hash == null)) throw Error("Corrupt video chunk");
    digest?.update(bytes);
    if (digest && at + bytes.length === file.sizeBytes && digest.digest("hex") !== file.videoSha256)
      throw Error("Video integrity check failed");
    yield bytes.subarray(Math.max(0, start - at), Math.min(block, end + 1 - at));
  }
}
