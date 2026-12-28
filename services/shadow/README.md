# L.U.K.A.S. Desktop for Windows x64

[German quick start and safety notes](README.de.md)

Test on a personal, disposable Windows 10 or 11 desktop without elevated rights. The executable starts a private loopback panel in the default browser. Do not share the launch URL. Stop with Ctrl+Alt+F8, the stop button or the console. Closing a tab does not stop the process. The session ends after ten minutes. The preview has no automatic screen interpretation.

## V3 · Voice tasks

Open /desktop on the authenticated dashboard, opt in to the configured fast model and pair with a single-use code and local consent. An authorized session supports up to ten requests, one in flight at a time. Free-form command text goes to the configured provider and may incur costs. The provider key stays on the server. No window lists or file contents are sent. The model has no tools. Only plain text for a new workspace note or a short allowlisted launch plan can be returned. A Lime overlay points to the verified window without moving the system pointer.

Say “Öffne den Editor und schreib mir ein Gedicht über das Meer” to generate, save, verify and open a fresh note. A local “Lade Blender herunter” uses Windows Package Manager to resolve the requested package, pin its ID and version, and check the download. Asking for the browser also opens the package manifest. “Installiere Blender” separately requires Windows-side confirmation for that package. Missing WinGet, consent requirements or ambiguous matches can block progress. Windows may require additional approvals. External installers can continue after the client exits. The model and phone relay cannot run package operations.

## Voice rehearsal · without pairing

- Select **Ton prüfen** to check five seconds of local microphone level. A missing signal requires checking Shadow input forwarding, iOS microphone permission and Windows sound input. Dictating into the text field with the iPhone keyboard is a fallback.
- Enable **Nur testen** before starting recognition. The browser may send audio to its provider. Typed and spoken commands now only show a preview. Other buttons remain active. Interim text never executes. Timing starts at final transcription. Turn rehearsal off and start the mic again for live commands.
- Say “Kannst du mir den Editor öffnen?” then “Mach ihn wieder groß”. The client checks the window and foreground state. Windows controls focus. Multiple editor windows may require manual selection.
- “Schreib mir ein kurzes Gedicht in den Editor” previews a labeled, fixed poem. “Schreib in den Editor: Hallo Issa” previews literal text. Only a separate click saves a fresh workspace file and opens it in Notepad. Optional free drafting uses an already available German-capable browser model on explicit request. No model is downloaded. Output is always plain draft text.
- The local grammar covers supported German requests. It does not interpret the screen. Raw input still requires the activation word and a local grant. Test on a clean desktop.

## Verify locally

- Start Calculator and Notepad, then refresh windows. A launch request only confirms handoff. Select a visible window, maximize, minimize, restore and bring it forward. Windows can deny focus. Selections expire after two minutes or a refresh.
- Create Test.txt, copy it to Second.txt, then rename that copy to Third.txt. Check the content in Explorer. Existing names must be rejected. Local file operations are limited to small UTF-8 .txt files and one subdirectory in the user profile's Lukas Workspace. Rename uses an exclusive hard link and removal of the earlier name on a compatible filesystem. An interruption may leave both names.
- Optional German voice input can send audio to the browser provider. Never dictate secrets. Local mouse and keyboard commands require a separate 60-second grant. Switch to an empty editor before dictating “Lukas schreibe Hallo”. These actions affect the foreground window and pointer and can reach beyond the file workspace. Keep other voices and untrusted audio away. Say “Lukas Eingabe sperren” to disarm.

## Optional relay

Disabled by default. Requires a single trusted API replica with LUKAS_API_TOKEN and LUKAS_SHADOW=1, the matching dashboard at /desktop and HTTPS. Use a fresh code within 90 seconds, verify the host and confirm on the PC. The relay accepts fixed launch commands, selected-window actions and opted-in writing requests after local confirmation. It does not send titles or file contents through the relay. The controller may request a stop. A relayed message is not a receipt. Do not enable the relay for older clients that allowed unrestricted remote input. Pairing is unnecessary for the standalone test.

## Build and verify

Use Go 1.25 or newer. From services/shadow run:

    go test ./...
    GOOS=windows GOARCH=amd64 go vet ./...
    GOOS=windows GOARCH=amd64 go build -buildvcs=false -trimpath -ldflags="-s -w" -o LUKAS.exe .

With npm ci in the repo root, use Node 24 and Playwright Chromium for the local tests:

    node --import tsx services/shadow/relay.test.mjs
    node --test services/shadow/panel.test.mjs

The panel tests use synthetic Windows responses. They do not prove native input, Windows focus, installed application availability, microphone behavior or hotkey delivery through Shadow. Verify these on the actual PC before relying on them.
