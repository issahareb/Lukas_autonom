// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";

/*
 * The volume level the orb is dancing to, WHY REAL and NOT ACCORDED. An animation that just pulsates
 * while being spoken looks the same at first glance — and falls apart the second someone pauses or
 * emphasizes a word. What makes the impression is exactly this coupling: loud = large, quiet =
 * small, pause = rest. Two sources, the same mechanical: - Listen: the microphone stream
 * (MediaStream). - Speak: the <audio> element in which the live connection writes Lukas' voice
 * (HTMLAudioElement). WHY A ref AND NO state. The level changes sixty times per second. As a React
 * state, that would be sixty renders per second for the whole subtree, instead of writing the
 * measuring loop tick into a ref, and if you need it, read it in its own rAF loop and touch the DOM
 * node directly.
 */

/** Both are allowed at the same time (louder wins). */
export type LevelSource = {
  stream?: MediaStream | null;
  element?: HTMLAudioElement | null;
  /** Without that, it is not measured — saves audio context and rAF in idle. */
  aktiv: boolean;
};

/**
 * Measures the current level (0...1) and writes it continuously into the returned ref.
 */
export function useAudioLevel({ stream, element, aktiv: active }: LevelSource) {
  const level = useRef(0);

  useEffect(() => {
    if (!active || (!stream && !element)) {
      level.current = 0;
      return;
    }

    type AudioCtor = typeof AudioContext;
    const Ctor: AudioCtor | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return; // No web audio: the orb remains calm, nothing breaks.

    const ctx = new Ctor();
    const analysers: AnalyserNode[] = [];
    let aborted = false;

    const newAnalyser = () => {
      const a = ctx.createAnalyser();
      // Small enough for fast response, big enough not to flicker.
      a.fftSize = 512;
      a.smoothingTimeConstant = 0.75;
      analysers.push(a);
      return a;
    };

    try {
      if (stream) {
        ctx.createMediaStreamSource(stream).connect(newAnalyser());
      }
      if (element?.srcObject && "getAudioTracks" in element.srcObject) {
        // Measure the stream without redirecting the element’s playback path.
        ctx.createMediaStreamSource(element.srcObject as MediaStream).connect(newAnalyser());
      }
    } catch {
      // A non-analyzable stream must not cost the conversation.
      void ctx.close();
      return;
    }

    // Some browsers start the context stopped; without that, the level remains stubbornly zero and
    // the orb stands still.
    if (ctx.state === "suspended") void ctx.resume();

    const puffer = new Uint8Array(analysers[0]?.frequencyBinCount ?? 0);
    let handle = 0;

    const measure = () => {
      if (aborted) return;
      let loudest = 0;
      for (const a of analysers) {
        a.getByteTimeDomainData(puffer);
        // Rms value instead of peak value: this follows the perceived volume, instead of turning out
        // at every crack.
        let sum = 0;
        for (let i = 0; i < puffer.length; i++) {
          const v = (puffer[i] - 128) / 128;
          sum += v * v;
        }
        loudest = Math.max(loudest, Math.sqrt(sum / puffer.length));
      }
      // Language is practically never above ~0.4 RMS – without lifting the Orb would remain almost
      // motionless even at normal volume.
      level.current = Math.min(1, loudest * 2.8);
      handle = requestAnimationFrame(measure);
    };
    handle = requestAnimationFrame(measure);

    return () => {
      aborted = true;
      cancelAnimationFrame(handle);
      level.current = 0;
      void ctx.close();
    };
  }, [stream, element, active]);

  return level;
}

// Preserve the existing module API for consumers.
export type { LevelSource as PegelQuelle };
export { useAudioLevel as useAudioPegel };
