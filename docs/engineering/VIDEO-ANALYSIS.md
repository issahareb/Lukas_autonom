# Personal chat video analysis

Attach a video using the plus menu in Personal chat. Uploading stores the file. Sending the message starts analysis. The chat shows accepted frame observations and audio segments separately. Press Stop to cancel. Uploads and accepted requests can persist even when later processing fails. Closing the browser alone does not stop a turn.

## Choose a review mode

The Personal chat composer shows the mode before sending a video. It defaults to Overview. API requests without a mode preserve Classic. A single choice applies to every selected video in that message.

| UI | videoMode | Image groups | Seconds per WAV | Example calls |
|---|---|---|---|---|
| Overview | `overview` | up to 48 selected frames | 30 | 6 + 3 |
| Precision | `precision` | up to 96 consecutive frames | 30 | 29 + 3 |
| Detail | `detail` | overview plus two separate images | 30 | 6 + 2 + 3 |
| Classic | `classic` | up to 48 consecutive frames | 15 | 57 + 6 |

Examples use the synthetic 90-second MOV at 30 fps with exactly 2,160,000 mono PCM samples. They count observation requests before the chat answer. Larger groups retain image volume and can make per-frame responses harder. Use Classic when a model struggles with 96 keys or long audio. No failed request is retried in a different mode.

For Detail, pass optional `videoAt` as a finite number in seconds relative to the first video PTS, or leave it empty in the UI for the strongest change. `videoRegion` accepts center, top, bottom, left or right. The default is center. The extra requests use a full frame and a crop covering half the width and height taken before resizing. A time outside any selected clip can invalidate the batch. Missing a text region or a low-contrast flash remains possible.

Overview and Detail decode each frame to a 64 by 36 grayscale thumbnail. They select up to three anchors per second including the first and last frame, plus short changes that fit unused cells in the last request. The second pass verifies the selected timestamps. Sparse IDs remain separate in the evidence. Never interpret missing intervals as proof of absence. Adjacent similar frame notes can be combined only when the original IDs are consecutive.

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

Set `LUKAS_VIDEO_MAX_REQUESTS` to a nonnegative integer for an optional ceiling on observation requests per chat turn. Zero blocks new reviews. If unset, existing limits still apply. Invalid settings block reviews. All selected videos are decoded before the first observation. Their combined request count must fit. Provision temporary storage for all selected clips and their decoded data until the batch finishes. This setting counts requests, so it cannot guarantee a currency ceiling. It does not change the spending policy for background work.

## Limits and failure handling

- Personal chat accepts 20 upload attempts per minute per server process, shared across conversations. Further attempts return HTTP 429 and a Retry-After header. Downloads and seeking remain available.
- Five attachments per upload, up to 128 MiB per video and per upload in total. Other attachments retain their 20 MiB limit. Check reverse proxy limits and timeouts separately. The server stores large videos in PostgreSQL chunks after migration `0042_attachment_chunks.sql`. Include the chunks in storage and backup planning.
- One video stream excluding cover images, up to four audio tracks, 600 seconds, 36,000 frames, and 33,554,432 source pixels per frame. Temporary media processing also has per-process time limits. Final evidence is capped at 180,000 characters per video. A model or the configured turn limits can stop processing earlier.
- An absent track is reported as absent. Unsupported audio, partial frame responses, a metadata/count mismatch, unreadable media, cancellation or exhausted limits stop the review. No partial timeline is presented as complete. Provider observation requests have no automatic fallback or retries. Resubmitting can incur fresh costs.

## Reproduce the checks

Use a clean checkout with locked dependencies, system FFmpeg and FFprobe. These tests use generated files and simulated responses. No API credentials or sample customer files are needed.

```sh
FFMPEG_BIN="$(command -v ffmpeg)" LUKAS_TEST_VIDEO=1 node --import tsx --test scripts/video.test.mjs scripts/video-modes.test.mjs scripts/attachment-video.test.mjs
```

The upload test creates a temporary PGlite database, runs migrations twice, sends a roughly 104 MB MOV through the HTTP route and verifies byte ranges, download, all 2,700 timestamps, 169 grids, and PCM equality against a separate decode. Additional fixtures check duplicates, a single white frame, the partly filled final grid, variable frame intervals, delayed stereo, no audio, incomplete responses, cancellation and request limits. The OpenAI client test intercepts network requests and inspects the body sent to a fake endpoint.

With a disposable loopback PostgreSQL instance and the test harness's `ADMIN_DATABASE_URL` configured, also run the chat regression. The worker isolates connections to loopback and intercepts model requests.

```sh
LUKAS_TEST_VIDEO=1 node artifacts/api-server/bench/regression/attachment-scope.mjs
```
