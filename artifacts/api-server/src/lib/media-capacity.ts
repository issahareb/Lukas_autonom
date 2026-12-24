// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { open, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";

const MiB = 1024 * 1024;
export const MAX_VIDEO_BYTES = 128 * MiB;
export const MAX_UPLOAD_BYTES = 20 * MiB;
export const selectionError = "Send one video at a time and at most 128 MiB of attachments per message.";

export function fitsMessage(items: {sizeBytes: number; video: boolean}[]) {
  let total = 0, videos = 0;
  for (const { sizeBytes, video } of items) {
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0 ||
        (!video && sizeBytes > MAX_UPLOAD_BYTES) || (video && ++videos > 1)) return false;
    total += sizeBytes;
  }
  return total <= MAX_VIDEO_BYTES;
}

// Reserve headroom for two concurrent uploads, one decoder and filesystem overhead.
// This is an admission check, not a filesystem quota. The app and DB use different disks.
export async function scratchAvailable(required = 1536 * MiB) {
  try {
    const { bavail, bsize } = await statfs(tmpdir());
    return bavail * bsize >= required;
  } catch { return false; }
}

export function videoQuota(raw = process.env.LUKAS_VIDEO_STORAGE_MIB) {
  if (raw === undefined) return 896 * MiB;
  const bytes = Number(raw) * MiB;
  return /^\d+$/.test(raw) && Number.isSafeInteger(bytes) ? bytes : 0;
}

let uploads = 0;
export function beginUpload() {
  if (uploads >= 2) return null;
  uploads++;
  let released = false;
  return () => { if (!released) { released = true; uploads--; } };
}

// One API process per replica. Pending work holds no files or database client.
export class ReviewQueue {
  private active = false;
  private waiting = new Set<() => void>();
  constructor(private readonly waitMs = 60_000) {}
  private lease() {
    this.active = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = false;
      this.waiting.values().next().value?.();
    };
  }
  async acquire(signal: AbortSignal): Promise<(() => void) | null> {
    signal.throwIfAborted();
    if (!this.active) return this.lease();
    if (this.waiting.size >= 2) return null;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        this.waiting.delete(wake);
        signal.removeEventListener("abort", cancel);
        clearTimeout(timer);
      };
      const wake = () => { cleanup(); resolve(this.lease()); };
      const cancel = () => { cleanup(); reject(signal.reason); };
      const timer = setTimeout(() => { cleanup(); resolve(null); }, this.waitMs);
      signal.addEventListener("abort", cancel, { once: true });
      this.waiting.add(wake);
    });
  }
}
export const reviewQueue = new ReviewQueue();

export async function mediaHeader(file: string) {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(96);
    const { bytesRead } = await handle.read(buffer);
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
}
