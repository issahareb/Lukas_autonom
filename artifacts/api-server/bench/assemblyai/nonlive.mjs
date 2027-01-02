// SPDX-License-Identifier: AGPL-3.0-only
// One scope per synthetic scenario. No live, customer or caller-supplied media.
import { transcribeSynthetic } from './provider.mjs';
import { synthesizeSynthetic } from './tts.mjs';

export function nonLiveScenario({ transcribe = transcribeSynthetic, synthesize = synthesizeSynthetic } = {}) {
  const jobs = new Map();
  let disposed = false;
  return {
    async run(kind) {
      if (disposed || !['recording', 'speaker-labels', 'read-aloud'].includes(kind))
        throw new Error('Unsupported synthetic task');
      // Both recording tasks use the same fixed fixture with speaker labels enabled.
      const speech = kind === 'read-aloud';
      const key = speech ? 'tts' : 'batch';
      const reused = jobs.has(key);
      if (!reused) {
        const job = Promise.resolve().then(() => speech ? synthesize() : transcribe('batch'));
        jobs.set(key, job);
      }
      const job = jobs.get(key);
      try {
        const result = await job;
        if (disposed) throw new Error('Scenario closed');
        if (result.fallback) jobs.delete(key);
        return { ...result, reused,
          ...(speech ? { audio: Buffer.from(result.audio) } : { segments: structuredClone(result.segments) }),
          ...(reused ? { estimatedUsd: 0 } : {}) };
      } catch (error) {
        if (jobs.get(key) === job) jobs.delete(key);
        throw error;
      }
    },
    close() { disposed = true; jobs.clear(); },
  };
}
