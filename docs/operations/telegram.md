# Telegram · Personal

## Deutsch

Der optionale Dienst läuft neben der Personal-Installation auf dem gleichen Rechner.
Er öffnet keinen Port. Er akzeptiert nur den privaten Chat der eingetragenen Person.
**Diese Person handelt als Betreiber mit den Rechten des privaten Chats.** Verwende
keine Kundenkonten und keine fremden Bots. Mehrere Bots desselben Betreibers können
mit getrennten Konfigurationsdateien und Chats laufen. Sie teilen das Gedächtnis
und die Berechtigungen derselben Instanz. Verschiedene Betreiber brauchen getrennte
Instanzen. Der Bot setzt kein Freigabefeld. Prüfe offene Freigaben im Dashboard.

1. Nutze Node.js 24 und einen eigenen Bot von [BotFather](https://t.me/BotFather)
   ohne Webhook oder andere laufende Empfänger. Prüfe deine eigene numerische
   Konto-ID, etwa im JSON-Export von Telegram Desktop. Ein Nutzername reicht nicht.
2. Speichere [telegram.mjs](../../scripts/telegram.mjs) in einem privaten Ordner
   außerhalb von Git. Lege dort mit den Befehlen unten eine Datei pro Bot an.
   Trage die Werte im Editor ein. Der private API-Schlüssel steht in der
   Installationsdatei `.env`. Ändere den Port bei Bedarf.
3. Starte einmal den Befehl mit `--init`. Er erstellt nur einen lokalen Chat.
   Ergänze die ausgegebene Zeile in der Datei. Starte dann den letzten Befehl
   und teste mit `/start`. Stoppe den Prozess mit Strg+C.

## English

Run this optional process on the Personal host with Node.js 24. It opens no
inbound port. **The single allowed account gets private operator chat privileges.**
Never connect customers. Use a dedicated [BotFather](https://t.me/BotFather) bot
without a webhook or another poller. Verify your numeric user ID in your Telegram
Desktop JSON export. Save [telegram.mjs](../../scripts/telegram.mjs) outside Git
in a private folder. Create a separate file per bot and fill in the values using
an editor. Copy the private API token from the installer's `.env`. Adjust the port
if needed. Run `--init` once and add the printed line to the file before starting.
It creates a dedicated local conversation. Try `/start` first. Use Ctrl+C to stop.
Bots on one instance share operator privileges and memory. Use separate instances
for different operators. No approval field is sent. Review approvals in the dashboard.

## Setup

```bash
umask 077
touch bot.env
chmod 600 bot.env
```

```dotenv
TELEGRAM_TOKEN=
TELEGRAM_OWNER=
LUKAS_API_TOKEN=
LUKAS_PORT=8080
TELEGRAM_MEDIA=0
```

```bash
node --env-file=bot.env telegram.mjs --init
# Add LUKAS_CONVERSATION=... to bot.env
node --env-file=bot.env telegram.mjs
```

## Datenschutz und Grenzen / Privacy and limits

- Telegram erhält Nachrichten, Anhänge und Antworten. Modellkosten sind möglich.
  Verwende keine vertraulichen Daten. Medien sind standardmäßig aus.
  Telegram receives messages, attachments and replies. Model charges can apply.
  Keep sensitive data out. Media is disabled by default.
- `TELEGRAM_MEDIA=1` accepts single JPEG photos and MP4 videos up to 20 MB.
  Einzelne Fotos und MP4-Videos bis 20 MB werden im Chat gespeichert.
  Check the dashboard for unlinked uploads after interruptions.
- Optional voice drafts / optionale Sprachentwürfe (Ogg, max. 120 s):
  install FFmpeg and whisper.cpp with `whisper-cli` on PATH and set
  `WHISPER_MODEL` to an absolute local model path. Review and resend as text.
  Prüfe das lokale Transkript und sende es als Text erneut.
- Only direct, non-forwarded messages sent after startup and up to five minutes old are processed.
  Start in the same private directory each time. The SQLite file records update
  IDs before processing to avoid repeating actions. Failed deliveries are not
  automatically retried. Prüfe nach Fehlern zuerst das Dashboard. Vor dem Start gesendete, ältere oder
  weitergeleitete Nachrichten werden ignoriert. Behalte die SQLite-Datei im
  selben privaten Arbeitsordner. Setze bei einem Tokenverlust die Schlüssel zurück.
