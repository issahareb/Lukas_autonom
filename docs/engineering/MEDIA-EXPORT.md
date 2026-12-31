# View video links, save and convert media

## In the iPhone app

Paste one Instagram post or reel, YouTube video, X/Twitter status or TikTok video. Tap **Watch this video**. **Watch at the source** opens it at the provider. **Let Lukas watch it** attaches it to the conversation after you confirm that you may use it. The app offers no download, conversion, saving or sharing of these videos, because App Store guideline 5.2.3 does not allow that without authorization from the source. An attached video plays inside the app only.

Neither choice makes a model request. Attaching uploads the video to the conversation on Personal. On Cloud, the iPhone samples four still images locally because the chat accepts images. A model receiving those stills cannot hear speech or see what happened between them. Check your question before sending. Sending can incur model costs. Use the normal chat send button only when you want to send the draft.

Cloud accepts authenticated requests for supported social post links only, with four requests per ten minutes per client address, an account stop check and a bounded conversion queue. It rejects attachment IDs and arbitrary file URLs. Both server variants need FFmpeg and FFprobe. Use of a third-party service in an App Store distribution requires checking that provider’s terms and obtaining any required authorization before distribution.

## In the Personal web dashboard

A single supported post link offers MP4 by default. After conversion you can play the preview or choose **Attach for Lukas to review**. This uploads the file and prepares a question. You send it separately. The following instructions also apply to other public HTTPS media links and drafts on Personal.

### Save a file from a browser

1. Paste one HTTPS link in a private Personal chat and add “Convert this video to MP3”. You can also attach one video and type “MP3”. Verify the hostname or the selected file before continuing.
2. If you paste a supported media link with “try again”, choose the format again. Lukas does not look up earlier links or formats. Select MP3, M4A, MP4 or the original. Use **Create MP3** (or the corresponding button for your selection) only for media you own or may download. Use **Use chat instead** if you want to discuss the link. Ordinary chat can forward the text to your configured model and incur charges.
3. If the site offers no usable file, tap **Choose your own video** and select an authorized original from Photos or Files. A successful upload replaces the link in the composer with the selected format. Check the draft, then tap **Create MP3** (or your chosen action). The picker never sends a chat message or starts an export by itself.
4. Choose **Save file**, or **Share file** on supported devices. On iOS you can use the share sheet to save to Files. Save before editing the source, switching chats or closing the result. The temporary file is discarded when the panel closes.

The export runs on your Lukas server with no model request. The source host sees a request from that server. A link can itself contain a secret. Avoid credentials and sensitive URLs. Normal draft storage on the device still applies. Uploading a video puts it in the existing private attachment store. Exporting it leaves the draft there until you remove it or send it.

## Which links work

| Input | Requested media |
| --- | --- |
| Public HTTPS audio or video file | The file, subject to type and size checks |
| YouTube watch, short or youtu.be share link | MP3 and M4A can use a direct audio file. MP4 can use a complete video or a matched pair of direct video and audio files. Original requires a single complete file. |
| TikTok video or short link | The download address published for the matching public post |
| Instagram post or reel | Public video metadata or a matching structured video on an accepted media host |
| X or Twitter status | Public video metadata or a matching structured video on video.twimg.com |
| Other public video pages | An advertised HTML audio, video, source or Open Graph media file |
| Private Personal chat attachment | The selected unsent video from that same conversation |

Website support depends on what the publisher makes available to the server at the time of the request. Public playback alone does not establish permission or file availability. A consent screen, login, geographical restriction, platform change or protected stream may prevent export. Use your own original file or a direct link you are allowed to use. Do not fetch protected music from external sources.

### When a YouTube share link fails

For an authorized, unrestricted clip, Lukas checks the public player data against the video ID. MP3 and M4A prefer the default direct audio track (MP4 audio or WebM), with a combined MP4 as a fallback. Only MP4 export may take two files from the same player response. Each must be accessible without cookies or a player script. The server checks both durations and the combined input size before encoding, then verifies the output streams. No partial result is offered if either track fails. A split source has no single original file. Pick MP4 to combine both tracks.

A restriction notice means the public player marked the video as unavailable or excluded by the export policy. A missing direct file means that the page did not advertise a supported file for your chosen format. A generic page error can also occur if the player response is absent or does not match. The application cannot determine every provider-side reason. For your own videos, an original from your camera roll is the most reliable input.

Lukas uses only static page metadata and literal JSON. It never imports browser cookies, runs player scripts, solves signatures, joins protected streams or uses third-party download sites. Playlists, live streams and batch downloads are outside this workflow. The platform fixtures are synthetic and do not certify live availability.

## Formats and limits

- **Original** keeps the validated source bytes. The download name is generated from the detected container.
- **MP3** uses the first audio track, stereo at 192 kb/s. **M4A** uses AAC at 160 kb/s. A missing audio track produces an explicit error.
- **MP4** uses H.264 with a maximum edge of 1,920 pixels and includes the first audio track as AAC if present. Audio-only files require an audio target.
- All input files together and the output are each limited to 128 MiB. The duration limit is ten minutes. Resolution, frame count, available scratch space, queue limits and a 175-second deadline also apply. Larger or incomplete exports fail rather than offering a partial file.
- The system installation needs FFmpeg with libx264, libmp3lame and AAC, and FFprobe in the same directory. The standard [video setup](../../DISTRIBUTION.md) applies. No platform keys or paid model are required.

## Privacy and verification

The authenticated owner route `POST /api/media/export` requires an explicit rights acknowledgment, a supported format and exactly one source. A source is either a URL or a conversation ID with a draft attachment ID. This is a manual dashboard action. It is unavailable to model tools, plugins and the public widget. The existing emergency stop and media queue apply. Each HTTPS hop goes through public-only address checks and DNS pinning. No internal allowlist, bearer token, browser session or source URL is passed to the decoder. The server removes the working directory after transfer, failure or cancellation.

Run the following checks after installing the locked dependencies. The SQL test needs a disposable loopback PostgreSQL instance configured through the repository's `ADMIN_DATABASE_URL` test setting.

```sh
node --import tsx --test artifacts/api-server/bench/regression/media-export.test.mjs
node artifacts/api-server/bench/regression/media-export-sql.mjs
npm run test --workspace=@workspace/lukas-ui -- src/pages/chat-flow.test.tsx
npm run build:ui
node artifacts/lukas-ui/scripts/check-browser-flows.mjs
```

The split-track test uses a locally generated tone and blank video. It checks the resulting codecs, duration and decoded audio, plus rejected redirects and mismatched lengths. The HTTP test decodes the resulting 90-second MP3 and verifies the duration. Its input has a silent audio track. A separate clip without an audio stream must fail audio export. The browser test uses a mock response to check the save action independently of the server.
