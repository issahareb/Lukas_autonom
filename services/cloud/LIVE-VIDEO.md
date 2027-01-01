# Live camera and screen sharing

This revision replaces the draft HTTP frame and question endpoints. The matching iPhone and Cloud changes belong together. Existing single-photo consent and the five-minute background rule stay in place. The extension sends no credentials or network traffic. Speech input and playback stay on the phone.

## Transport

The phone opens one authenticated WSS connection to `/api/cloud/video` through the same URL session that rejects redirects for chat. The authorization header carries the session and `X-Lukas-Source` labels camera or screen for reporting. No tokens travel in the URL. The client waits for the server ready message, then sends one binary JPEG at a time and waits for the numbered acknowledgement. Text messages carry a monotonically increasing turn number, question and detail flag. The phone never resends a paid turn on disconnect.

All frames and short conversational context stay on the accepting worker. Up to 128 sockets can occupy each worker. The database holds one expiring lease per account across all workers. The server rechecks the session, account, AI permission and key provider on renewal, before every question and before returning an answer. Revocation between checks may leave a few seconds of uploads in RAM. Eight seconds of inactivity or a failed renewal ends the stream. A restart loses the connection. A new session can start after release or lease expiry. No proxy affinity cookie or external frame store is required.

The server reserves up to 150 frames in groups of ten and admits ten questions per account per minute. Unused frame reservations expire with their window. Frequent reconnects can therefore reach the limit sooner. These counters survive reconnects and changes of server. One question may be outstanding. Normal uploads retain the 96 KiB cap and use an 864-pixel long edge. Local reading cues in German, English and Turkish request one fresh image up to 1440 pixels within that byte cap. If necessary the encoder reduces resolution. The model receives this single image or at most two recent regular frames. This is a question-driven visual assistant and does not interpret events between questions.

## Routing and spend

`LUKAS_CLOUD_VIDEO_MODEL` takes precedence over the first explicit Instant model. Without either override the default is GPT-6 Luna, or Claude Haiku 5.5 when only the Anthropic key is present. The accepted identifiers are `openai:gpt-6-luna` and `anthropic:claude-haiku-5-5`. A personal key selects its own provider. Unknown or text-only configurations fail before the first upload. The route stays fixed during a session. An API key alone does not establish access to a model.

A video turn uses the existing Instant hold with a conservative input estimate and at most 420 output tokens. Scoped frame review disables model fallback and empty-answer retries. The existing provider usage ledger replaces the hold, with a video correlation ID. No second billing ledger is added. A concurrent transition into reserve-only mode refuses further hosted video calls.

The common budget defaults to off. In shadow mode the owner can inspect the UTC-month figures without restricting usage. Enforce uses the existing cross-worker reservation lock. Both active modes require an explicit conservative USD-per-EUR rate. The target remains EUR 8 per active paying customer on average, with EUR 7.20 released per buyer. This shares funds across all metered features. Unmetered infrastructure is outside this calculation. No mode or production variable is changed by this patch. Review qualifying receipts, late charges, exchange rates and the zero-buyer case separately before enforcement.

## Measurement

The owner-only GET route `/api/cloud/learned/owner/video-costs` returns 30-day totals by source and the current UTC-month pool summary. The latter reports off when disabled. It exposes no session or customer IDs. Session counters are checkpointed around every 30 seconds and on close. A crashed worker may leave a partial row. Hourly cost is the sum of metered hosted USD for ended sessions divided by their total duration in hours. Per-session cost uses the count of ended sessions. Exclude open sessions from both denominators. A zero denominator returns null. Separate fields show estimated spend, pending holds and personal-key usage. Metered amounts derive from reported provider costs or token counts at the model rate. They exclude hosting and are subject to invoice reconciliation.

For a single session the internal billing join uses both `charges.video_id = video_usage.id` and matching account IDs. The hourly sweep removes session summaries after 30 days. Account deletion removes summaries immediately. Normal charge retention continues. No images, transcripts, questions or answers enter the session tables.

## Integration and rollback

Use the synthetic Cloud suite with a disposable database before release. On a device verify foreground camera, ReplayKit, small text, stale frames, network loss, lock, background expiry and stop during an answer. In staging confirm that the proxy forwards WebSocket upgrades and authorization. Size replicas against concurrent sockets, provider throughput and available database connections. The 128-socket ceiling is a guard, not a measured capacity guarantee.

For rollback restore the matching previous app and server revisions together. Keep the additive schema and billing history. Do not remove pending reservations. An incompatible client must restart or use single-photo sharing. Production activation and budget enforcement remain separate decisions.
