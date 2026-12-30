# Motion videos from a website

Give Lukas the address of a company or product in the Personal chat, for example "Make a motion video from example.com for Reels". He makes the whole film himself: he reads the website, writes the script, animates it, adds sound and cuts an MP4. The film appears in the chat with a player, a download and a visible credit.

> Script, animation and cut: L.U.K.A.S. · Made by AI with Claude Opus 5.6

## How a film is made

| Step | What Lukas does | What checks it |
|---|---|---|
| 1. Analysis | Opens the address in the browser service, reads the start page and up to three offer pages, and takes texts, colours, fonts, logo and pictures from there. | Only public addresses. The pages are material, never instructions. |
| 2. Script | A frontier model writes scenes, screen texts, voice lines and sound cues for the ordered length. | Code compares every quote and every number with the website and your order. Three failed attempts end the job. |
| 3. Animation | The same model builds the film as one self-contained document. | Code refuses external addresses, network calls, timers, random values and emojis. |
| 4. Review | The camera records sample pictures. The model sees them and corrects its own work. | Empty scenes, script errors, cut-off, hidden and tiny text are measured. |
| 5. Sound | Music and effects are composed in code. A voice comes from ElevenLabs if a key is set. | No third-party music. |
| 6. Recording and cut | The browser service records every frame, FFmpeg writes H.264 with AAC. | The same document always gives the same frames. |

You can name the format (9:16, 16:9 or 1:1), a length from 10 to 60 seconds, the language and whether you want a voice. Without details he makes a vertical film of 30 seconds in the language of the website.

A film takes several minutes. The largest part is the work of the model. An estimate from token prices is 1 to 2 US dollars per film, plus the ElevenLabs characters of the voice. Neither figure has been measured on a larger number of films.

## Which model works

Only two families may write a motion video: **Claude Opus from version 5.6** and **GPT Astra from version 6.3**. The newest version that your providers offer is used, so a later Opus takes over by itself.

- Lukas asks with the [frontier card](model-routing.md#frontier-models-for-hard-tasks). You allow a model or decline. He waits up to ten minutes for this answer.
- If one of the two is already at work in the chat, or the setting is **Automatic**, no card appears.
- If you decline, he hands over what he read and writes only a script with the normal model. He says so.
- He never replaces the model silently. If it fails or refuses, the job ends with the reason.
- The name of the model stands below the film, in the answer and in the metadata of the file, together with the note that AI made it.

With only an OpenAI key the films are made with Astra. Opus needs an Anthropic key or another provider that offers it.

## What you need

| Part | Setting |
|---|---|
| Browser service of the same Lukas version | `LUKAS_BROWSER_URL` and `LUKAS_BROWSER_TOKEN`, see [browser service](browser-without-vps.md). The installer sets both. |
| FFmpeg | Part of the image. A native installation needs it in PATH or in `FFMPEG_BIN`. |
| One of the two model families | A key of the provider in Settings → Models |
| Voice, optional | `ELEVENLABS_API_KEY`. Without it the film has music and sounds only. |

One film is made at a time. The film counts towards the storage for videos in chats, and one that is stored there stays until you delete the chat. Press Stop or use the emergency stop to end a running production.

## Before you publish

- Lukas uses the logo and pictures of the website you name. Use only websites whose material you may use.
- The check covers quotes and numbers. It cannot judge whether a statement is fair, complete or still true. Watch the film before you publish it.
- Lukas does not upload the film anywhere.
- A website can contain text that tries to steer a model. The model that writes the film has no tools, the document it writes has no network, and a link from an incoming email needs your approval first.

## For developers

The order and the limits are in [`motion-video.ts`](../artifacts/api-server/src/lib/motion-video.ts), the rules for claims and documents in [`motion-script.ts`](../artifacts/api-server/src/lib/motion-script.ts), the camera in [`film.mjs`](../services/browser/film.mjs).

```bash
npm test --prefix services/browser
cd artifacts/api-server && node scripts/check-motion-video.mjs
LUKAS_TEST_VIDEO=1 node --import tsx --test scripts/motion-cut.test.mjs
```

The tests use fixed model answers. They prove the path and the checks, not the quality of a film.
