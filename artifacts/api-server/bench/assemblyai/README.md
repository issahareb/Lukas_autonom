# Optional AssemblyAI transcription for L.U.K.A.S.

This server-side evaluation path is separate from application startup. No HTTP endpoint, scheduler, client keys or production switch. The only audio source is a fixed German exchange rendered by eSpeak NG with two artificial voices. Neither a request property nor a file path can designate a recording as synthetic. Do not mount recordings, customer volumes or production secrets into this process.

## Existing routes on main

- Dashboard, widget and SIP use GPT Live via src/lib/ai/voice-session.ts and live-session.ts. Input/output transcript deltas, interruption handling and confirmations stay with the live session. Telnyx does not fork media here.
- src/routes/phone.ts uses gpt-4o-mini-transcribe for a short operator hint after a direct spend reservation. No change to its concurrency guard, budget, or destination.
- SpokenChatPage.swift describes on-device recognition. scripts/telegram.mjs uses local Whisper and requires review. Video review and call recordings have no connection to this benchmark.

## Routing

Run from artifacts/api-server/bench/assemblyai on a dedicated test host with Node 22.13+ (node:sqlite), workspace dependencies (ws), espeak-ng and ffmpeg. For genuine offline use and fallback install whisper-cli and set WHISPER_MODEL to an absolute local model path. Local tools run synchronously in this standalone process only.

- node compare.mjs offline always uses local Whisper. This is the default.
- node compare.mjs batch selects EU Universal-2 with utterances and timestamps.
- node compare.mjs stream selects EU STT-3.7-Realtime with dominant speaker per turn. Consume interim events by order, replacing earlier text. A reset invalidates all turns. Only the returned result is authoritative.
- Remote modes require NODE_ENV=test, LUKAS_ASSEMBLYAI_SYNTHETIC=1 and a dedicated server secret ASSEMBLYAI_API_KEY. Otherwise routing stays local. All remote modes also require the confirmed trial and durable ledger below. Remote commands may consume credit. Run only after separate authorization and confirmation of an unupgraded trial with no paid overage. No automatic credit balance detection.
- On timeouts, missing finals, connection loss, quota failure or invalid jobs, discard remote output and try local Whisper once. Missing local tools or model cause an explicit failure. No paid secondary provider. A submitted remote job may still finish and incur usage. No automatic resubmission.

## Comparison and measurement

| Route | Latency characteristic | Accuracy evidence to collect | Estimated API USD/h | Failure behavior |
| --- | --- | --- | --- | --- |
| Local whisper-cli | Whole file plus model load, CPU dependent | German word error rate, no labels here | 0 plus host compute | Independent of network, needs model |
| Existing mini-transcribe | Whole operator hint, 30 s timeout | German hint word error rate | ~0.18 | Existing error response, no retry |
| AssemblyAI batch | Upload plus processing and 1.5 s polling | Word error rate and utterance labels | 0.15 + 0.02 | 60 s deadline, local fallback |
| AssemblyAI streaming | Connection plus 100 ms frames and endpointing | First nonempty text, final words, turn labels | 0.30 + 0.12 per connected hour | Audio duration plus 12 s deadline, local fallback |
| GPT Live | Integrated speech response and sideband deltas | Existing firstInputTranscriptMs and firstOutputSignalMs | Full conversation pricing | Unchanged, no extra STT dependency |

These are list-price estimates, not measured bills. The CLI reports elapsed time from routing, first text where applicable, normalized word error rate and distinct labels. Stream cost uses the reported session duration when available, otherwise elapsed time. Fallback cost is unknown. A speaker label is neither a verified identity nor proof of correct attribution. Two artificial voices may be merged. For later authorized comparisons, repeat on the same host, separate fallback results, report p50/p95 and failure counts, and review speaker boundaries against the known voice change. Do not infer customer accuracy or a latency winner from one fixture.

Offline tests for later use require no credentials or external programs. Run node --test provider.test.mjs and node mutations.mjs separately. The mutation runner first exercises the unchanged adapter then requires assertion failures for each in-memory edit.

Sources: [AssemblyAI pricing](https://www.assemblyai.com/pricing), [streaming](https://www.assemblyai.com/docs/streaming/api-spec/streaming-websocket), [model selection](https://www.assemblyai.com/docs/pre-recorded-audio/select-the-speech-model), [trial](https://support.assemblyai.com/articles/5370767329-can-i-sign-up-for-free), [OpenAI pricing](https://platform.openai.com/pricing/).

## Synthetic German speech and the conditional $50 trial

The [TTS HTTP API](https://www.assemblyai.com/docs/tts/getting-started/quickstart) receives only the fixed German reference, using a catalog voice and an EU endpoint. Run `node tts.mjs > synthetic.wav` in the isolated benchmark directory after authorization. The command writes WAV to redirected stdout and metadata to stderr. Local eSpeak renders the two-voice fixture if remote use is blocked or fails. Cloud TTS renders the reference with one voice and does not replace the two-voice STT fixture. No live chat integration or customer data.

The [free TTS offer](https://www.assemblyai.com/explore/text-to-speech) alone does not establish that the account's STT credits also cover TTS. The application cannot verify the billing plan. Keep external requests disabled unless the provider confirms all three modes draw on the same unused $50 trial, paid overage is impossible, and the trial is dedicated to this harness. Disable access before any account upgrade, price change or competing use.

| Local ceiling | USD | Reservation |
| --- | ---: | --- |
| TTS | 25 | $15 per million input characters |
| Streaming STT | 15 | $0.42 per session hour with labels |
| Batch STT | 10 | $0.17 per audio hour with labels |

These caps are local estimates, not provider-side subaccounts. No transfers, monthly resets, paid fallback or automatic initialization. For an approved isolated host only:

1. Set NODE_ENV=test and LUKAS_ASSEMBLYAI_SYNTHETIC=0. Only after confirmation set LUKAS_ASSEMBLYAI_TRIAL=shared-50-free-only. Set LUKAS_ASSEMBLYAI_LEDGER to one absolute SQLite file on a private persistent local volume. Use one host and one ledger for the entire trial. Never copy or recreate it to recover credit.
2. On first setup only, run `node credits.mjs init`. It refuses to overwrite an existing file. Preserve the ledger across restarts. Stop and reconcile with the dashboard if it is lost or if any charges are unclear.
3. Only for separately authorized synthetic runs, provide ASSEMBLYAI_API_KEY to that server process and enable LUKAS_ASSEMBLYAI_SYNTHETIC=1. Disable it immediately afterwards. Without all gates, speech remains local. Offline tests use temporary ledgers and fake transports.

Atomic SQLite updates reserve before any network access. Missing or busy storage blocks remote use. Batch durations round up to seconds. Streams reserve 3 hours plus a minute as a conservative hold, then reduce it once using the final [session duration](https://www.assemblyai.com/docs/streaming/message-sequence). Failed or ambiguous attempts retain their reservations. This may stop tests early. Compare provider usage before further spending. No test can guarantee the provider's future billing behavior.

## Live voice and non-live work

GPT Live continues to own WebRTC and SIP audio, full duplex and interruptions. AssemblyAI has no access to the live service. The isolated nonLiveScenario() adapter routes recording and speaker-label jobs to one AssemblyAI batch and read-aloud to AssemblyAI TTS, subject to all trial restrictions above. Only fixed synthetic data is supported. Close the scope after the scenario. Streaming STT remains an independent synthetic benchmark. Customer uploads and private text never enter these paths.

- Native WebRTC standby is off unless LUKAS_LIVE_STANDBY=verified. Enable only after comparing first words, short utterances after wake, p50/p95 response times, interruptions and missed syllables against the same GPT Live baseline on the target devices. The [provider](https://developers.openai.com/api/docs/guides/live-conversations) warns of potential wake latency. No change to microphone tracks, SIP, voice choice or VAD thresholds.
- After 60 seconds without transcripts the opted-in session can enter provider standby. A confirmed pause starts a separate five-minute grace period. Resume, transcript activity, audio output, commentary, new work or a lost sideband invalidate the timer. Active work, queues, pending acknowledgements and valid challenges protect the connection. Existing absolute session limits still apply. Aborted private setup closes via the existing authenticated close flow.
- A per-session window suppresses identical transcript fragments with the same role and timing. A 30-second bounded memory cache for authorized operator retries reuses just the transcription. Delivery still validates the active call. No recording is kept by the cache.
- Delegations retain their real spending and policy category. The adapter uses the shared PR 316 reviewed-routing implementation. With no suitable LUKAS_REVIEWED_ROUTES evidence the original route remains. No audio model is routed through it. Chat-only shortcuts remain chat-only.
- Classic widget playback reuses up to eight completed MP3 clips for one minute inside one open widget. Closing the panel or leaving the page clears this memory. No server-wide cache of private replies.

Prepared test entry points in artifacts/api-server/scripts are voice-efficiency.test.mjs and check-live-session.mjs. No latency or savings claim follows from synthetic fixtures alone.

## Railway one-shot runner

Use this folder alone as the build context, with Railway Root Directory
`/artifacts/api-server/bench/assemblyai` and Dockerfile Path `Dockerfile`.
Leave build and start overrides empty. Keep one replica, restart policy NEVER,
no public networking, cron, health endpoint or pre-deploy command. Confirm
2 vCPU and 2 GB RAM before authorizing a run. Keep automatic deployment off.

The speech process runs as UID/GID 1000. An absent or disabled LUKAS_SPEECH_JOB exits
without work. The image command limits each job to 300 seconds with a five-second
kill grace period. No model or package downloads happen at startup.

- The build uses a pinned Node image and npm ci with ws 8.23.4 and integrity
  copied from the repository root lock. Build tools and Git stay in build stages.
  Debian system packages follow the Bookworm repositories at build time.
- CPU-only [whisper.cpp v1.8.2](https://github.com/ggml-org/whisper.cpp/tree/4979e04f5dcaccb36057e059bbaed8a2f5288315)
  builds just whisper-cli and its dependencies. The multilingual
  [base model](https://huggingface.co/ggerganov/whisper.cpp/blob/0b364b566045a405be7225ee1e415a073e04da77/ggml-base.bin)
  is checked against SHA-256 from the model repository and SHA-1 from the
  [upstream list](https://github.com/ggml-org/whisper.cpp/blob/4979e04f5dcaccb36057e059bbaed8a2f5288315/models/README.md)
  before copying to /opt/models/ggml-base.bin (root-owned, 0444).
- Temporary audio stays under /tmp/speech. Only the ledger and spent run IDs
  belong on the private 100 MB mount at /data/assemblyai. The mount hides any
  image directory ownership. The fixed entrypoint prepares only the mounted
  directory (0700, UID/GID 1000) for ledger jobs, then drops root, supplementary
  groups and capabilities before starting tini and Node. Existing files are
  never recursively modified. Every accounting operation requires owner-only
  ledger files (0600), no links and matching ownership. An empty job does
  nothing. Local tasks need no volume. All selected jobs require visible
  cgroup v2 ceilings of at most two CPUs and 2 GiB. Unknown or unlimited
  settings block the job before any provider call. Leave the start override empty.
  Never initialize a second ledger, delete spent tickets or use ephemeral storage.

### Modes for separately authorized runs only

Keep NODE_ENV=test and the staged model and ledger paths. Select exactly one
LUKAS_SPEECH_JOB value for a later approved execution, then clear the job.
Do not place keys in build arguments, source files, command lines or logs.

| Job | Effect |
| --- | --- |
| disabled or unset | Exit successfully without a job |
| tests / mutations | Run the selected isolated suite only with SYNTHETIC off |
| offline | Generate the fixed German dialogue and transcribe locally with Whisper |
| init | Initialize the ledger exactly once on the mount with confirmed trial and remote use off |
| batch / speaker-labels | Submit one synthetic recording via the existing batch adapter |
| read-aloud | Generate the fixed synthetic speech sample, log metadata only |

For tests, mutations, offline and init use LUKAS_ASSEMBLYAI_SYNTHETIC=0.
Local runs need no key. Remote modes require the confirmed trial, a dedicated
secret, existing ledger, LUKAS_ASSEMBLYAI_SYNTHETIC=1 and a fresh
LUKAS_SPEECH_RUN_ID (12–64 lowercase letters, digits or hyphens). The runner
consumes the ID before dispatch, including on failure. No streaming job is
exposed. The runner reports a nonzero exit if the requested remote provider
was unavailable, even when local fallback succeeded. Restore the off switch,
remove the job and reconcile usage after each run. Never retry automatically.

No execution is authorized by this document. The shared credit pool alone
does not establish that overages cannot be charged. Confirm account terms,
EU prices and parameters before enabling remote modes. Validate the build,
mount, CPU time, Whisper timeout and accuracy only under separate approval.
