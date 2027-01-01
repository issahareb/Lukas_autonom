// SPDX-License-Identifier: AGPL-3.0-only
// WebRTC only. A deployment must qualify short first turns and barge-in before opting in.
export function standbyConfig(browser: boolean, enabled = process.env.LUKAS_LIVE_STANDBY) {
  return browser && enabled === "verified"
    ? { wake_policy: { type: "speech" }, idle_timeout_s: 60 }
    : {};
}

export const pausedGraceMs = 5 * 60_000;
type Busy = { working: boolean; activeWork?: unknown; queue: readonly unknown[];
  challenge?: { expires: number }; commentaryAcks: { size: number };
  ended: boolean; closing?: unknown; transport: "webrtc" | "sip" };

export function canRelease(state: Busy, now: number) {
  return state.transport === "webrtc" && !state.ended && !state.closing &&
    !state.working && !state.activeWork && !state.queue.length && !state.commentaryAcks.size &&
    (!state.challenge || state.challenge.expires <= now);
}

// Only the provider can confirm standby. Never use missing transcripts as a silence detector.
export class PausedSession {
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0;
  clear() {
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  activity(type: unknown) {
    if (!this.timer) return;
    if (type === "session.resumed" || type === "session.started" ||
          type === "session.delegation.created" || type === "session.output_audio.delta" ||
          type === "session.input_transcript.delta" || type === "session.output_transcript.delta") this.clear();
  }
  pause(ready: () => boolean, release: () => void) {
    if (this.timer) return;
    const generation = this.generation;
    const expire = () => {
      if (generation !== this.generation) return;
      this.timer = undefined;
      if (ready()) release();
      else {
        this.timer = setTimeout(expire, pausedGraceMs);
        this.timer.unref();
      }
    };
    this.timer = setTimeout(expire, pausedGraceMs);
    this.timer.unref();
  }
}

// Event IDs already cover ordinary transport retries. Some replays have new or absent IDs.
// Distinct timestamps (including genuine repeats of a word) must remain independent.
export class TranscriptWindow {
  private readonly keys = new Set<string>();
  seen(role: string, start: number, end: number, fragment: string) {
    if (end <= start || !fragment || fragment.length > 1024) return false;
    const key = JSON.stringify([role, start, end, fragment]);
    if (this.keys.has(key)) return true;
    this.keys.add(key);
    if (this.keys.size > 256) this.keys.delete(this.keys.values().next().value!);
    return false;
  }
  clear() { this.keys.clear(); }
}
