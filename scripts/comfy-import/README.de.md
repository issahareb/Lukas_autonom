# L.U.K.A.S. – Modellverwaltung für ComfyUI

Für eine persönliche Instanz mit einem API-Prozess und einem vertrauenswürdigen Linux-Pod. Der Importer startet oder stoppt keine GPU. Laufzeit, Speicher und Datenverkehr können Kosten verursachen.

## Einmal verbinden

1. Auf dem Pod müssen Python ab 3.11, curl, sha256sum und ein unter /workspace eingehängtes Volume mit einem eindeutigen ComfyUI-Modellverzeichnis vorhanden sein. Die Unterordner checkpoints und loras dienen zur Erkennung. Die Pakete verwenden außerdem diffusion_models, text_encoders und vae. Bei mehreren Installationen COMFY_MODEL_ROOT auf den absoluten, echten Pfad unter /workspace setzen. Nur in einer isolierten, selbst verwalteten Umgebung verwenden. Terminal, ComfyUI und Dateiverwaltung vor Zugriff durch Dritte schützen.
2. In der angemeldeten Oberfläche Studio → ComfyUI · Bildmodelle öffnen. Alternativ im Chat der Weboberfläche /modell eingeben. Den Pod-Befehl prüfen, kopieren und im privaten Terminal des Pods ausführen. Er lädt nur das versionierte Python-Skript, kontrolliert dessen SHA-256 und startet es für den angegebenen HTTPS-Host. Zielhost und Quellcode vor Ausführung prüfen. Der Importer öffnet keinen eingehenden Port.
3. Nur die angezeigte öffentliche HMAC-SHA-256-Kennung in diesem Studio einfügen und „Pod verbinden“ wählen. Das neu erzeugte Verbindungsgeheimnis authentifiziert den Pod per HTTPS. Die API behält dafür nur den Fingerabdruck im Arbeitsspeicher. Keine fremden Kennungen verwenden. Nach spätestens zwölf Stunden, API-Neustart oder manueller Trennung ist eine neue Kopplung nötig. Der Hintergrundprozess endet nach 15 Minuten ohne erfolgreiche Abfrage. Bei einem Pod-Neustart erneut koppeln.
4. Zum Installieren ein Paket auswählen, Quelle und Lizenz prüfen und bestätigen. Alle fünf Pakete belegen zusammen 79,46 GB für elf verschiedene Dateien. Zusätzlich müssen 2 GiB frei bleiben. Die Größe des größten Pakets sagt nichts über den tatsächlich benötigten Grafikspeicher aus. Eine neue Sitzung kann die Pakete erneut prüfen. Bereits passende Dateien werden lokal validiert.
5. Über die Auswahlliste ein geprüftes Modell wählen. „Leere Vorlage in ComfyUI speichern“ legt bei kompatiblen Kernknoten einen neuen leeren Workflow im API-Format über 127.0.0.1 auf Port 8188 an. In ComfyUI die Modellliste aktualisieren, unter Workflows die LUKAS-Datei öffnen und den Bildtext dort eingeben. Es gibt keinen automatischen Start und keine Änderung eines geöffneten Workflows. Unterstützung für Workflow-Import, Knoten und Hardware hängt von der installierten ComfyUI-Version ab.

## Eigene Modelllinks

Nur öffentliche Modellseiten oder unterstützte Einzeldateien von Hugging Face und Civitai ohne Zugangsdaten einfügen. „Link prüfen“ fragt Metadaten über den Pod ab. Dateiname, Revision, SHA-256, Größe, Lizenz und Zielordner vor der Freigabe prüfen. Eine Prüfsumme belegt Dateigleichheit. Sie garantiert weder Vertrauenswürdigkeit noch Kompatibilität. Einzelimporte erzeugen keine Vorlage. In ComfyUI die Datei im passenden Loader anhand ihres SHA-256-Namens wählen.

Pro Datei sind höchstens 32 GiB erlaubt. Kein fremder Code, keine Erweiterungen oder automatischen Installationen aus dem Chat. Daten werden im jeweiligen Modellordner unter lukas/ als geprüfte Safetensors-Dateien abgelegt. Das Dateisystem muss Hardlinks unterstützen. Bei Start als root werden nur neue lukas-Unterordner einem freien numerischen Benutzer zugewiesen. Vor dem Netzwerkzugriff gibt der Prozess die Root-Rechte ab. Keine Rechte bei einem Fehler erweitern. Ein Abbruch lässt bereits veröffentlichte Dateien bestehen. Bei unklarem Status zuerst den Pod prüfen. Offene Aufträge werden nach Neustart nicht automatisch wiederholt.

## Grenzen und Betrieb

Die API verarbeitet Kopplung, öffentliche Modelllinks, Dateimetadaten, Auswahl und Status. Die Modellverwaltung überträgt keine Bildtexte oder Bilder. Der bisherige Cloud-Chat und andere Studio-Funktionen haben eigene Datenwege. Ein gemieteter Pod verarbeitet Daten außerhalb des Endgeräts. Die direkte Verbindung zu ComfyUI separat absichern.

Die temporäre Kopplung erfordert die Authentifizierung des Inhabers. COMFY_IMPORT_ENABLED=0 sperrt den Import. Alternativ für verwaltete Installationen COMFY_IMPORT_ENABLED=1 und ein eigenes zufälliges COMFY_IMPORT_TOKEN aus 64 kleinen Hexzeichen in der geschützten Umgebung beider Seiten einrichten. Auf dem Pod zusätzlich LUKAS_IMPORT_HOST ohne Schema setzen und das geprüfte Skript ohne Argumente als unprivilegierter Benutzer ausführen. Für die interaktive Kopplung entfallen diese Variablen.

## Offline-Tests

Im Projektstamm mit vorhandenen Abhängigkeiten und Node 24 ausführen.

```sh
python3 -B scripts/comfy-import/test_worker.py
node --test scripts/comfy-import/test-api.mjs
node scripts/comfy-import/test-flow.mjs
(cd artifacts/lukas-ui && ../../node_modules/.bin/vitest run src/components/model-import.test.tsx src/pages/chat-flow.test.tsx)
```
