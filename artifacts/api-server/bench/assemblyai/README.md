# Optional AssemblyAI transcription for L.U.K.A.S.

This server-side evaluation path is separate from application startup. No HTTP endpoint, scheduler, client keys or production switch. The only audio source is a fixed German exchange rendered by eSpeak NG with two artificial voices. Neither a request property nor a file path can designate a recording as synthetic. Do not mount recordings, customer volumes or production secrets into this process.

## Existing routes on main

- Dashboard, widget and SIP use GPT Live via src/lib/ai/voice-session.ts and live-session.ts. Input/output transcript deltas, interruption handling and confirmations stay with the live session. Telnyx does not fork media here.
- src/routes/phone.ts uses gpt-4o-mini-transcribe for a short operator hint after a direct spend reservation. No change to its concurrency guard, budget, or destination.
- SpokenChatPage.swift describes on-device recognition. scripts/telegram.mjs uses local Whisper and requires review. Video review and call recordings have no connection to this benchmark.

## Routing

Run from artifacts/api-server/bench/assemblyai on a dedicated test host with Node 22+, workspace dependencies (ws), espeak-ng and ffmpeg. For genuine offline use and fallback install whisper-cli and set WHISPER_MODEL to an absolute local model path. Local tools run synchronously in this standalone process only.

- node compare.mjs offline always uses local Whisper. This is the default.
- node compare.mjs batch selects EU Universal-2 with utterances and timestamps.
- node compare.mjs stream selects EU STT-3.7-Realtime with dominant speaker per turn. Consume interim events by order, replacing earlier text. A reset invalidates all turns. Only the returned result is authoritative.
- Remote modes require NODE_ENV=test, LUKAS_ASSEMBLYAI_SYNTHETIC=1 and a dedicated server secret ASSEMBLYAI_API_KEY. Otherwise routing stays local. Both remote commands may consume credit. Run only after separate authorization and confirmation of an unupgraded trial with no paid overage. No automatic credit balance detection.
- On timeouts, missing finals, connection loss, quota failure or invalid jobs, discard remote output and try local Whisper once. Missing local tools or model cause an explicit failure. No paid secondary provider. A submitted remote job may still finish and incur usage. No automatic resubmission.

## Comparison and measurement

| Route | Latency characteristic | Accuracy evidence to collect | Estimated API USD/h | Failure behavior |
| --- | --- | --- | --- | --- |
| Local whisper-cli | Whole file plus model load, CPU dependent | German word error rate, no labels here | 0 plus host compute | Independent of network, needs model |
| Existing mini-transcribe | Whole operator hint, 30 s timeout | German hint word error rate | ~0.18 | Existing error response, no retry |
| AssemblyAI batch | Upload plus processing and 1.5 s polling | Word error rate and utterance labels | 0.15 + 0.02 | 60 s deadline, local fallback |
| AssemblyAI streaming | Connection plus 100 ms frames and endpointing | First nonempty text, final words, turn labels | 0.30 + 0.12 per connected hour | Audio duration plus 12 s deadline, local fallback |
| GPT Live | Integrated speech response and sideband deltas | Existing firstInputTranscriptMs and firstOutputSignalMs | Full conversation pricing | Unchanged, no extra STT dependency |

These are list-price estimates, not measured bills. The CLI reports elapsed time from routing, first text where applicable, normalized word error rate and distinct labels. Stream cost approximates connection duration. Fallback cost is unknown. A speaker label is neither a verified identity nor proof of correct attribution. Two artificial voices may be merged. For later authorized comparisons, repeat on the same host, separate fallback results, report p50/p95 and failure counts, and review speaker boundaries against the known voice change. Do not infer customer accuracy or a latency winner from one fixture.

Offline tests for later use require no credentials or external programs. Run node --test provider.test.mjs and node mutations.mjs separately. The mutation runner first exercises the unchanged adapter then requires assertion failures for each in-memory edit.

Sources: [AssemblyAI pricing](https://www.assemblyai.com/pricing), [streaming](https://www.assemblyai.com/docs/streaming/api-spec/streaming-websocket), [model selection](https://www.assemblyai.com/docs/pre-recorded-audio/select-the-speech-model), [trial](https://support.assemblyai.com/articles/5370767329-can-i-sign-up-for-free), [OpenAI pricing](https://platform.openai.com/pricing/).
