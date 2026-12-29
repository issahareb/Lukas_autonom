// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/** Telnyx serializes unsigned counters as decimal strings or JSON numbers. */
export function mediaCounter(value: unknown, maximum: number): number | null {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= maximum
    ? value : null;
}

type Anchor = { ticks: number; chunk: number; ms: number };

/**
 * One instance per provider connection. PCMU and PCMA have an 8 kHz RTP
 * clock. Align independent random starting offsets on the server's monotonic
 * timeline. Without RTCP sender reports the first arrival is our best estimate.
 * Never move the high-water mark backwards for a reordered packet.
 */
export class PhoneRtpClock {
  private anchors: Partial<Record<"inbound" | "outbound", Anchor>> = {};

  milliseconds(track: "inbound" | "outbound", ticks: number, chunk: number, arrival: number): number {
    const previous = this.anchors[track];
    let ms = arrival;
    if (previous) {
      // Signed modulo-2^32 distance, including wrap and packets from just before it.
      const delta = (ticks - previous.ticks) | 0;
      ms = previous.ms + delta / 8;
      if (chunk <= previous.chunk) return ms;
      // Recover from a sender restart or a long network interruption on this track only.
      if (Math.abs(ms - arrival) > 1000) ms = arrival;
    }
    this.anchors[track] = { ticks, chunk, ms };
    return ms;
  }
}
