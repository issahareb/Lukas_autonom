// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";

// Short retries of the same operator upload may reuse text only after the
// active outgoing call has been authorized again. Never retain the audio.
export class HintTranscripts {
  private entries = new Map<string, { text: string; timer: ReturnType<typeof setTimeout> }>();
  async read(authorization: string | undefined, id: number, context: string, mime: string, data: Buffer, run: () => Promise<string>) {
    if (!authorization || !context) return run();
    const key = createHash("sha256").update(JSON.stringify([authorization, id, context, mime, "de", "gpt-4o-mini-transcribe"]))
      .update(data).digest("hex");
    const hit = this.entries.get(key);
    if (hit) return hit.text;
    const text = await run();
    if (text.trim() && text.length <= 2000 && this.entries.size < 32 && !this.entries.has(key)) {
      const timer = setTimeout(() => this.entries.delete(key), 30_000);
      timer.unref();
      this.entries.set(key, { text, timer });
    }
    return text;
  }
}
