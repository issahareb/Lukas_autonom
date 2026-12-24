# Personal chat video analysis

Attach a video using the plus menu in Personal chat. Uploading stores the file. Sending the message starts analysis. The chat shows accepted frame observations and audio segments separately. Press Stop to cancel. Uploads and accepted requests can persist even when later processing fails. Closing the browser alone does not stop a turn.

## Choose a review mode

The Personal chat composer shows the mode before sending a video. It defaults to Overview. API requests without a mode preserve Classic. Send one video per message.

| UI | videoMode | Image groups | Seconds per WAV | Example calls |
|---|---|---|---|---|
| Overview | `overview` | up to 48 selected frames | 30 | 6 + 3 |
| Precision | `precision` | up to 96 consecutive frames | 30 | 29 + 3 |
| Detail | `detail` | overview plus two separate images | 30 | 6 + 2 + 3 |
| Classic | `classic` | up to 48 consecutive frames | 15 | 57 + 6 |

Examples use the synthetic 90-second MOV at 30 fps with exactly 2,160,000 mono PCM samples. They count observation requests before the chat answer. Larger groups retain image volume and can make per-frame responses harder. Use Classic when a model struggles with 96 keys or long audio. No failed request is retried in a different mode.

For Detail, pass optional `videoAt` as a finite number in seconds relative to the first video PTS, or leave it empty in the UI for the strongest change. `videoRegion` accepts center, top, bottom, left or right. The default is center. The extra requests use a full frame and a crop covering half the width and height taken before resizing. A time outside the clip can invalidate the review. Missing a text region or a low-contrast flash remains possible.

Overview and Detail decode each frame to a 64 by 36 grayscale thumbnail. They start with up to three frames per second, including the first and last frame of the clip. When space is tight, a brief change can replace a quiet sample in the same second if a matching thumbnail is retained within the preceding two seconds. Endpoints and the strongest additional change per second stay selected. A short local change lasting up to 250 ms can also qualify when the thumbnail returns to the same background. Single-frame flash candidates have priority. This reuses the existing FFmpeg frame hashes and never adds grids or requests relative to the original sampling plan. The frame count within a grid and the encoded bytes can change.

Thumbnail equality is approximate evidence about the scene. Fine text, color-only differences and movement on a noisy background can escape detection. Use Precision when every frame matters. The omitted candidate count includes unselected brief changes, not all events that might have been missed. The second pass verifies the selected timestamps. Sparse IDs remain separate in the evidence. Never interpret missing intervals as proof of absence. Adjacent similar frame notes can be combined only when the original IDs are consecutive.

## What goes to the models

The server runs system FFmpeg and FFprobe in a private temporary directory. The decoder only accepts listed media containers and local file input. It never uses the upload name as a command or path. Files are removed in a finally block. As with other attachment processing, use a patched distribution and an unprivileged application user. Provide disk space for the original, decoded audio and grids. A hard process kill can leave temporary files.

- **Images.** Each selected presentation frame goes to a cell of a 4 by 4 JPEG grid in reading order. Cells fit within 384 by 216 pixels for landscape or 216 by 384 for portrait. The same decode emits the list of frame timestamps. Variable frame intervals and identical successive frames are retained. The final grid can have unused cells. Precision and Classic include all frames. Other modes disclose sampling.
- **Sound.** Each audio stream becomes 24 kHz, signed 16-bit PCM, mono or stereo. More channels are mixed to stereo. Consecutive WAV segments of 15 or 30 seconds include silence and the final fraction of a segment. Windows longer than 15 seconds must return two nonempty observations split at 15 seconds. The audio prompt asks for verbatim speech, music, nonverbal sounds, silence and uncertainty. Captions alone cannot replace this input. The first timestamp comes from the stream start time. Later audio times follow the decoded sample count. Containers with timestamp discontinuities may have less accurate alignment.
- **Observations.** The observer has no tools. The vision model receives up to three grids (six for Precision), the frame numbers, timestamps and the focus of the question. It must return a keyed observation for every real cell. It may explicitly mark an unchanged frame. Adjacent identical notes are stored as ranges with first and last frame numbers. Audio is reviewed separately. The final chat model receives both timelines, marked as untrusted evidence. The chat records a foreign-content marker in the existing policy system. The review step stores counts. The answer itself can quote the recording.
- **Limits of the evidence.** Frame numbers and segment counts verify coverage of transport and responses. A model can still misread small text, miss a one-frame detail, hallucinate a transcript or misidentify sounds. The grids reduce resolution. The result is unsuitable for forensic or safety-critical verification without human review.

## Setup and request costs

Install [FFmpeg and FFprobe](../../DISTRIBUTION.md#running-with-video) together. The standard system package contains both. The selected chat model or configured vision profile must accept images. The chat pins the review to that provider and uses the ordinary model policy, metering, cancellation, time and token controls. Provider access to sensitive material needs the same review as any other external inference.

| Selected provider | Soundtrack handling |
| --- | --- |
| OpenAI | Defaults to `gpt-audio-mini` for audio using Chat Completions. Images use Responses. Both requests set `store: false`. |
| Google or compatible local endpoint | Uses the same model by default. It must accept `input_audio` with WAV on Chat Completions for files with sound. Check whether a local configuration points to a remote gateway. |
| Anthropic | Files with sound stop before any media request. Select a provider that accepts both types of media. Files without audio only require vision. |

Optionally set `LUKAS_VIDEO_AUDIO_MODEL` to a provider-prefixed audio model on the same provider, such as `local:audio-model`. A different provider is rejected. Local gateways control their own downstream routes. Review their privacy and pricing terms separately.

**Classic request count.** Divide the frame count by 48 and round up. Add each audio track's duration in seconds divided by 15, rounded up per track. A 90-second video at 30 fps with exactly 90 seconds of mono PCM requires 57 visual and six audio observations. Codec padding may add another segment. The final chat response and any later user-requested work consume additional calls. Duration, latency and dollar cost vary by provider. No paid cost or quality result is implied by these counts.

Set `LUKAS_VIDEO_MAX_REQUESTS` to a nonnegative integer for an optional ceiling on observation requests per chat turn. In Personal chat, zero and malformed values reject a video before saving a message, decoding or contacting a provider. Uploads still store bytes. An unset value preserves the existing policy. A positive cap is checked against the decoded clip before the first observation. It excludes the final answer and does not limit currency or background spending. Use simulated providers in tests regardless of this setting.

## Limits and failure handling

- Personal chat accepts 20 upload attempts per minute and two uploads in flight per server process. Further attempts return HTTP 429. Downloads and seeking remain available. A process admits one video review at a time and two FIFO waiters for up to 60 seconds. Waiting does not occupy a decoder. The slot is released after media processing, including on failure. Run one API process for a single global decoder. Multiple replicas require distributed scheduling for that guarantee.
- Up to five files per upload. The upload and the message each permit one video and 128 MiB total, including previously uploaded selections. Each other file remains limited to 20 MiB. Allow multipart overhead up to 129 MiB on the proxy. Check the real ingress and timeout separately. A slow connection can still fail.
- New videos get a SHA-256 digest and each 768 KiB block gets its own digest. Migrations 0042 and 0043 are required. Older rows remain readable with nullable hashes. Full reads check the complete file and partial reads check the touched chunks when hashes exist. A backup can compare legacy bytes but cannot prove they were intact before that backup.
- The API checks for 512 MiB of free temporary space before upload and 1536 MiB before a review. These checks do not reserve disk space. Monitor both the app disk and database volume.
- `LUKAS_VIDEO_STORAGE_MIB` defaults to 896 MiB of raw video across Personal chats, including drafts. Zero or malformed values block new video uploads. HTTP 507 means insufficient storage or quota. The database serializes video writes to enforce the limit. Allow additional capacity for Base64, tables, WAL, other data and backups. Deleting rows may only free space internally. The quota cannot replace volume monitoring.
- By default all drafts remain. Only with explicit retention approval, set `LUKAS_VIDEO_DRAFT_DAYS` to 1–9999. The next successful video upload removes older unsent video drafts across chats in the same transaction. Linked attachments are excluded. There is no timer and no expiry of sent clips.
- One video stream excluding cover images, up to four audio tracks, 600 seconds, 36,000 frames, and 33,554,432 source pixels per frame. Temporary media processing also has per-process time limits. Final evidence is capped at 180,000 characters per video. A model or the configured turn limits can stop processing earlier.
- An absent track is reported as absent. Unsupported audio, partial frame responses, a metadata/count mismatch, unreadable media, cancellation or exhausted limits stop the review. No partial timeline is presented as complete. Provider observation requests have no automatic fallback or retries. Resubmitting can incur fresh costs.

## Reproduce the checks

Use a clean checkout with locked dependencies, system FFmpeg and FFprobe. These tests use generated files and simulated responses. No API credentials or sample customer files are needed.

```sh
FFMPEG_BIN="$(command -v ffmpeg)" LUKAS_TEST_VIDEO=1 node --import tsx --test scripts/video.test.mjs scripts/video-modes.test.mjs scripts/attachment-video.test.mjs scripts/media-capacity.test.mjs
```

The upload test creates a temporary PGlite database, runs migrations twice, sends a roughly 104 MB MOV through the HTTP route and verifies byte ranges, download, all 2,700 timestamps, 169 grids, and PCM equality against a separate decode. Selection tests cover 15/16/17 and 31/32/33 second boundaries, repeated backgrounds, overlays, complete grids and variable timestamps. Additional fixtures check duplicates, a single white frame, the partly filled final grid, variable frame intervals, delayed stereo, no audio, incomplete responses, cancellation and request limits. The OpenAI client test intercepts network requests and inspects the body sent to a fake endpoint.

With a disposable loopback PostgreSQL instance and the test harness's `ADMIN_DATABASE_URL` configured, also run the chat regression. The worker isolates connections to loopback and intercepts model requests.

```sh
LUKAS_TEST_VIDEO=1 node artifacts/api-server/bench/regression/attachment-scope.mjs
node lib/db/backup-probe.test.mjs
node artifacts/api-server/bench/regression/video-storage.mjs
```

Use matching PostgreSQL client binaries on PATH. The storage test uses an ephemeral local database, a streaming loopback proxy and a synthetic 128 MiB MOV-shaped file for storage only. It checks multipart overhead, one extra byte, all 171 chunk digests, concurrent quota admission, optional draft expiry, interrupted export, equal-length corruption and a native dump restored into a separate test database. Real decode tests use separate, playable fixtures. Never point this suite at a forwarded port or an operational cluster.

## Run without a separate execution server

The API uses local FFmpeg and FFprobe subprocesses. No remote shell is needed for video. For a deployment with an independent, authenticated browser service and no shell tools, set these values **on a release that supports disabled mode**.

```dotenv
LUKAS_EXECUTION_BACKEND=disabled
LUKAS_DIRECT_SSH_COMMANDS=false
LUKAS_HOST_EXECUTOR_ENABLED=false
LUKAS_PAUSE_VPS_BACKGROUND=false
LUKAS_VIDEO_MAX_REQUESTS=0
LUKAS_VIDEO_STORAGE_MIB=896
```

Keep the independent browser URL and token configured. Verify the destination privately. Inventory the old executor, running tasks, backups, scheduled jobs and private traces before removing SSH settings or retiring any machine. Check other services separately. This switch covers the built-in shell and sandbox, not external integrations or arbitrary URLs. A deployment needing unattended command execution still needs a suitably isolated executor. Never substitute privileged access to the application host.

In an isolated copy of the intended image, after removing VPS credentials, run `node --import tsx scripts/video-readiness.mjs --require-no-vps` with the project dependencies installed. It checks local binaries, scratch space and configuration flags without making network calls. It cannot verify DNS, browser reachability, actual ingress, free database space or provider budgets. Test browser authentication, a complete upload, byte ranges, cancellation and restart in an approved test environment before rollout. Keep inference blocked until separately authorized. For reviews that outlast the request timeout, use a durable job worker before enabling them.

## Recovery and rollout

1. Confirm available volume space, backup retention and a recent recoverable database archive. Verify a restore to an isolated target before updating a live deployment. Never restore over the source for a rehearsal.
2. Apply the additive migrations before serving traffic. Upgrade all writers together. Verify the exact deployed revision, browser, upload and digest checks. Monitor queue rejections, temporary disk, database growth and failed cleanups. Suspend new video writes with a zero quota if needed.
3. The JSON export uses one consistent snapshot. The application importer only restores supported knowledge categories. Use a native PostgreSQL backup for full recovery. The backup probe compares table counts and video manifests against the snapshot exported to pg_dump. A successful rehearsal does not configure recurring backups or replace an off-host archive.
4. To roll back, stop new work, drain requests, retain the additive columns and revert the application. Older versions do not enforce the new limits or disabled mode. Keep SSH credentials absent and block video traffic until verified. Restore a validated backup to a separate database if data recovery is necessary.
