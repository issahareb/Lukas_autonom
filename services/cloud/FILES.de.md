# Persönliche Dateien

Unter Konto → Dateien verwalten legt die iPhone-App Kopien ausgewählter Dokumente ab. Die Dateien-App vermittelt den Zugriff auf eingerichtete Anbieter wie iCloud Drive, OneDrive und Google Drive. Ein späterer Wechsel des Originals ändert die Kopie nicht. Ein Download stellt die Kopie über das Teilen-Menü bereit. Das Kontoexport-JSON enthält ein Verzeichnis, keine Binärdaten. Es gibt keine automatische Modellfreigabe.

| Tarif | Gesamt | Je importierter Datei | Davon maximal für Chat-Anhänge | Je Chatnachricht |
| --- | ---: | ---: | ---: | ---: |
| Free | 500 MiB | 20 MiB | 50 MiB | 4 MiB |
| Pro | 25 GiB | 500 MiB | 1 GiB | 20 MiB |
| Max | 100 GiB | 2 GiB | 5 GiB | 20 MiB |

Die Gesamtsumme umfasst gespeicherte Dateien, offene Reservierungen, Chat-Anhänge und deren PDF-Layout. Chattext und Gedächtnis bleiben unabhängig. Die Grenze für Chat-Anhänge schützt die bisherige PostgreSQL-Speicherung. Vorhandene Dateien bleiben am bisherigen Ort. Nach einem Tarifwechsel bleiben Lesen und Löschen möglich. Die Dateiverwaltung akzeptiert bis zu 10.000 Einträge je Konto, höchstens acht offene Importe und keine leeren Dateien.

## Serverseitige Vorbereitung

Für alle Replikate desselben Dienstes einen eigenen privaten, verschlüsselten EU-Bucket mit gesperrtem öffentlichem Zugriff, HTTPS und identischen Einstellungen verwenden. Den Zugriff auf GetObject, PutObject und DeleteObject unter vault/v1/ beschränken. Keine automatische Löschung aktiver Objekte. Bei Versionierung auch die Frist für alte Versionen festlegen.

- LUKAS_FILES_URL enthält die vollständige Bucket-URL ohne Zugangsdaten.
- LUKAS_FILES_REGION enthält die Signaturregion des Anbieters.
- LUKAS_FILES_KEY und LUKAS_FILES_SECRET ausschließlich als Server-Secrets hinterlegen.
- LUKAS_FILES_TIERING=on ist optional und setzt Unterstützung für INTELLIGENT_TIERING voraus. Vorher Preise und Mindestgrößen prüfen.
- LUKAS_COMPUTER_TMPFS=on ist unabhängig vom Dateispeicher. Es legt pro isoliertem Befehl ein privates /tmp mit maximal 256 MiB an. Nur auf Rechnern mit Mount-Unterstützung und ausreichend RAM aktivieren. Der Arbeitsordner bleibt persistent.

Ohne vollständige Bucket-Konfiguration bleiben die bisherigen Tarife aktiv. Bei einer Störung verhindern fehlende Zugriffsrechte das Laden der Objekte. Den Bucket bei bestehenden Dateien keinesfalls unkoordiniert wechseln. Datenbank und Objektbestand gemeinsam sichern und wiederherstellen. Beim Zurückrollen bleiben die neuen Tabellen erhalten. Ohne Konfiguration pausieren Zugriff und physische Bereinigung.

## Betrieb

Der Server reserviert die unkomprimierte Dateigröße unter Kontosperre. Er verarbeitet 4-MiB-Blöcke und prüft beim Lesen jeweils SHA-256. Identische Blöcke innerhalb eines Kontos teilen Speicher. Logisch zählt jede Kopie. Nur kleinere gzip-Ergebnisse werden gespeichert. Die Archivansicht greift nach 90 Tagen ohne Zugriff. Lesen holt Dateien zurück. Ein Wechsel der physischen Speicherklasse hängt vom Anbieter ab.

Abgebrochene Importe verfallen nach 24 Stunden Inaktivität. Ein Löschauftrag bleibt bis zur erfolgreichen Bereinigung erhalten. Betreiber sollten die Warteschlange vault_garbage, Fehlerraten sowie Speicher-, Anfrage- und Transferkosten überwachen. Die Wartung läuft minütlich. Vor einer Freigabe mit einem getrennten Test-Bucket Abbrüche, Neustart, Download, Löschung und einen über 2 GiB liegenden Grenzfall prüfen. Die vorbereiteten synthetischen Fälle liegen in cloud.test.mjs und vault-mutations.mjs.
