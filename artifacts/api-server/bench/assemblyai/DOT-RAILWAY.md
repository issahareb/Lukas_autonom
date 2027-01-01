# Dot · AssemblyAI nur für synthetische Sprachtests

Erst nach separater Freigabe bearbeiten. Keine Änderungen am produktiven api-server, am Client oder an gemeinsamen Railway-Variablen.

1. Nur einen bereits vorhandenen, isolierten Testdienst ohne Kundendaten, Produktionszugänge, öffentliche Route und automatische Jobs verwenden. Falls keiner existiert, den fehlenden Dienst melden und nichts anlegen.
2. Im AssemblyAI-Konto den Free-Tier-Status, Restguthaben, Ausschluss kostenpflichtiger Nutzung und Gültigkeit für EU-Streaming, Sprechertrennung und Datei-Transkription klären. Separat klären, ob TTS denselben Guthabentopf nutzt. Keine API-Probe, Zahlungsdaten oder Tarifänderung.
3. Nur bei bestätigtem Gratisbetrieb den eigenen Testschlüssel direkt als serverseitiges Secret ASSEMBLYAI_API_KEY vormerken. Keinen Wert in Chat, Git, Logs oder Screenshots übernehmen. LUKAS_ASSEMBLYAI_SYNTHETIC auf 0 lassen. NODE_ENV muss im isolierten Dienst bereits test sein. Vorhandene Entwürfe erhalten.
4. Über die Konfiguration feststellen, ob espeak-ng, ffmpeg, whisper-cli und ein lokaler Modellpfad WHISPER_MODEL vorgesehen sind. Fehlendes nur melden. Keine Prüfungen ausführen, nichts aktivieren, bauen oder deployen.

Nur den Status und offene Punkte zurückmelden. Ausführung und Verbrauch bleiben gesperrt, bis Issa einen separaten Test freigibt.

## Ergänzung für den gemeinsamen 50-Dollar-Testtopf

Bitte schriftlich oder im Konto klären, ob das **volle, ungenutzte** Guthaben gemeinsam für deutsche TTS, Streaming-STT und Datei-STT inklusive Sprechertrennung in der EU gilt und keine Nachbelastung möglich ist. Ein kostenloser TTS-Zugang allein reicht dafür nicht aus.

Die lokalen Obergrenzen im Entwurf sind 25 USD für TTS, 15 USD für Streaming und 10 USD für Dateien. Bei unklarer Lage LUKAS_ASSEMBLYAI_TRIAL ungesetzt lassen. Nur bei bestätigtem, exklusivem Gratisbetrieb nach Freigabe den Wert shared-50-free-only und LUKAS_ASSEMBLYAI_LEDGER als absoluten Pfad auf einem bereits vorhandenen privaten persistenten Volume vormerken. Ein einziger Testhost mit Node ab 22.13 und einer gemeinsamen SQLite-Datei für den gesamten Zeitraum ist vorgesehen.

Kein Volume anlegen, keine Datenbank initialisieren, keine bestehenden Zähler ersetzen, keinen Test starten. LUKAS_ASSEMBLYAI_SYNTHETIC bleibt auf 0. Es gibt keine automatische Umbuchung beim Anbieter.

## Startrechte und Grenzen

Nur den neuen Commit im Testdienst vormerken. Kein eigener Startbefehl und kein
RAILWAY_RUN_UID erforderlich. Der feste Einstieg bereitet nur den Mountpunkt vor
und startet den Sprachprozess ohne Rootrechte. Ohne Auftrag endet der Container
sofort. Sobald eine Dienstinstanz existiert, die Limits auf zwei vCPU und 2 GB
setzen. Der Runner verlangt bestätigte cgroup-Grenzen vor jedem Auftrag.
Keine Aktivierung, keine Abrechnungsinitialisierung und kein automatischer Lauf.
