// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// G.711 mono. Keep at most one minute of samples, even if a sender floods the socket.
export class BusinessWave {
  private frames = new Map<number, Buffer>();
  private samples = 0;
  add(chunk: number, payload: string) {
    if (this.frames.has(chunk)) return;
    const bytes = Buffer.from(payload, "base64");
    if (this.samples + bytes.length > 480000 || this.frames.size >= 12000) return;
    this.samples += bytes.length;
    this.frames.set(chunk, bytes);
  }
  clear() {
    for (const bytes of this.frames.values()) bytes.fill(0);
    this.frames.clear();
    this.samples = 0;
  }
  render(codec: "PCMU" | "PCMA") {
    if (!this.samples) return;
    const wav = Buffer.alloc(44 + 2 * this.samples);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    let offset = 44, peak = 0;
    for (const [, bytes] of [...this.frames].sort(([a],[b]) => a - b)) {
      for (const byte of bytes) {
        const value = byte ^ (codec === "PCMU" ? 255 : 85);
        const scale = (value >> 4) & 7;
        const low = value & 15;
        let sample: number;
        if (codec === "PCMU") {
          sample = ((low * 8 + 132) << scale) - 132;
          if (value & 128) sample = -sample;
        } else {
          sample = scale ? (low * 16 + 264) << (scale - 1) : low * 16 + 8;
          if (!(value & 128)) sample = -sample;
        }
        peak = Math.max(peak, Math.abs(sample));
        wav.writeInt16LE(sample, offset);
        offset += 2;
      }
    }
    this.clear();
    // Digital silence is 0 for mu-law, +/-8 for A-law.
    return { wav, silent: peak <= 8 };
  }
}
