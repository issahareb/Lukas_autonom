# Dot · AssemblyAI nur für synthetische Sprachtests

Erst nach separater Freigabe bearbeiten. Keine Änderungen am produktiven api-server, am Client oder an gemeinsamen Railway-Variablen.

1. Nur einen bereits vorhandenen, isolierten Testdienst ohne Kundendaten, Produktionszugänge, öffentliche Route und automatische Jobs verwenden. Falls keiner existiert, den fehlenden Dienst melden und nichts anlegen.
2. Im AssemblyAI-Konto den Free-Tier-Status, Restguthaben, Ausschluss kostenpflichtiger Nutzung und Gültigkeit für EU-Streaming, Sprechertrennung und Datei-Transkription klären. Separat klären, ob TTS denselben Guthabentopf nutzt. Keine API-Probe, Zahlungsdaten oder Tarifänderung.
3. Nur bei bestätigtem Gratisbetrieb den eigenen Testschlüssel direkt als serverseitiges Secret ASSEMBLYAI_API_KEY vormerken. Keinen Wert in Chat, Git, Logs oder Screenshots übernehmen. LUKAS_ASSEMBLYAI_SYNTHETIC auf 0 lassen. NODE_ENV muss im isolierten Dienst bereits test sein. Vorhandene Entwürfe erhalten.
4. Über die Konfiguration feststellen, ob espeak-ng, ffmpeg, whisper-cli und ein lokaler Modellpfad WHISPER_MODEL vorgesehen sind. Fehlendes nur melden. Keine Prüfungen ausführen, nichts aktivieren, bauen oder deployen.

Nur den Status und offene Punkte zurückmelden. Ausführung und Verbrauch bleiben gesperrt, bis Issa einen separaten Test freigibt.
