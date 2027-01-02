# Persönliche Dateien

Unter Konto → Dateien verwalten legt die iPhone-App Kopien ausgewählter Dokumente ab. Die Dateien-App vermittelt den Zugriff auf eingerichtete Anbieter wie iCloud Drive, OneDrive und Google Drive. Ein späterer Wechsel des Originals ändert die Kopie nicht. Ein Download stellt die Kopie über das Teilen-Menü bereit. Das Kontoexport-JSON enthält ein Verzeichnis, keine Binärdaten. Es gibt keine automatische Modellfreigabe.

| Tarif | Gesamt | Davon maximal für Chat-Anhänge | Je Chatnachricht |
| --- | ---: | ---: | ---: |
| Free | 500 MiB | 50 MiB | 4 MiB |
| Pro | 25 GiB | 1 GiB | 20 MiB |
| Max | 100 GiB | 5 GiB | 20 MiB |

Für persönliche Dateien gibt es keine feste Anzahl und keine zusätzliche Größenobergrenze je Datei. Eine einzelne Datei darf den gesamten noch freien Speicher belegen. Die Gesamtsumme umfasst gespeicherte Dateien, offene Reservierungen, Chat-Anhänge und deren PDF-Layout. Chattext und Gedächtnis bleiben unabhängig. Die Grenze für Chat-Anhänge schützt die bisherige PostgreSQL-Speicherung. Vorhandene Dateien bleiben am bisherigen Ort. Nach einem Tarifwechsel bleiben Lesen und Löschen möglich. Leere Dateien sind ausgeschlossen. Je Konto dürfen acht Importe gleichzeitig offen sein. Beim neunten meldet der Server HTTP 429. Die Server prüfen den verfügbaren Speicher unter Kontosperre bei der Reservierung und beim Abschluss.

### Dateiliste auf dem iPhone

Die App lädt jeweils eine Seite mit bis zu 100 fertigen Einträgen über `POST /api/cloud/vault/list`. Im JSON-Body stehen optional `query` (wörtlicher Teil des Dateinamens ohne Unterscheidung der Groß- und Kleinschreibung), `scope` (all, active, archive), `sort` (recent, name, size), `limit` (1 bis 100) und `cursor`. Die Antwort enthält `files` und `next`. Bei `next: null` ist die letzte Seite erreicht. Die Suche umfasst auch noch nicht geladene Seiten des angemeldeten Kontos. Sortiert wird nach letzter Nutzung absteigend, Name aufsteigend oder Größe absteigend. Die ID entscheidet bei Gleichstand. Beim Wechsel von Konto, Suche, Filter oder Sortierung neu beginnen. Änderungen während des Blätterns erscheinen spätestens nach Aktualisieren der Liste.

Ältere Apps erhalten über GET weiterhin das JSON-Array, das der Server in Seiten ausliefert. Diese Apps halten die gesamte Liste lokal und können eigene Downloadgrenzen haben. Vor dem neuen iPhone-Client Cloud und Datenbankschema aktualisieren. Bei separaten Übertragungsservern müssen auch beide Server und die Eingangsroute fünfstellige Blocknummern akzeptieren. Beim Max-Tarif hat eine 100-GiB-Datei 25.600 Blöcke mit Nummern von 0 bis 25.599. Große Transfers benötigen Zeit und lokal freien Platz. Gültige Tarifgrenzen für Chat-Anhänge bleiben separat.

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

Abgebrochene Importe verfallen nach 24 Stunden Inaktivität. Ein Löschauftrag bleibt bis zur erfolgreichen Bereinigung erhalten. Betreiber sollten die Warteschlange vault_garbage, Fehlerraten sowie Speicher-, Anfrage- und Transferkosten überwachen. Die Wartung läuft minütlich. Vor einer Freigabe mit einem getrennten Test-Bucket Abbrüche, Neustart, Download, Löschung sowie mehr als 10.000 Einträge, alle Sortierungen, Übertragungen über Block 9.999 hinaus und eine Datei an der jeweiligen Tarifgrenze prüfen. Die vorbereiteten synthetischen Fälle liegen in cloud.test.mjs und vault-mutations.mjs.

## Optionales EU-Profil für den gemeinsamen Kostenpool

Diese Konfiguration ist im Repository vorbereitet. Sie legt keine Konten, Buckets, Server, DNS-Einträge oder Secrets an. Ohne Profil gilt der vorhandene S3-Betrieb. Alle Replikate eines Dienstes müssen gleichzeitig auf denselben Bestand und dasselbe Profil zeigen. Keine Mischschreibphase mit alten Versionen. Das Profil setzt die Migration der Cloud-Datenbank voraus.

### Hauptspeicher

Einen privaten OVHcloud-Bucket in einer EU-3-AZ-Region mit gesperrtem öffentlichem Zugriff, SSE-OMK als Standard, ohne zusätzliche Objektversionen und ohne altersbasierte Löschregel verwenden. Objektversionen im Hauptbucket würden bei einer Klassenänderung die alte Kopie behalten. Das Profil fordert bei jedem PUT zusätzlich AES256 an. Für den Archivprozess auch HEAD und CopyObject innerhalb desselben Präfixes erlauben. Die Clients bekommen keine S3-Zugangsdaten.

```dotenv
LUKAS_FILES_PROFILE=ovh-eu
LUKAS_FILES_REGION=eu-west-par
LUKAS_FILES_URL=https://s3.eu-west-par.io.cloud.ovh.net/BUCKET
LUKAS_FILES_TIERING=off
LUKAS_FILES_TRANSFER=railway
LUKAS_FILES_BACKUP_ROUTE=railway
LUKAS_FILES_ARCHIVE=off
```

BUCKET durch den privaten Namen ersetzen. Alternativ ist eu-south-mil für den Hauptspeicher vorbereitet. LUKAS_FILES_KEY und LUKAS_FILES_SECRET ausschließlich über den jeweiligen Secret Store bereitstellen. Zusätzlich gelten der bestehende Poolmodus shadow, auto oder enforce und der konservative Kurs LUKAS_POOL_USD_PER_EUR. Das EU-Profil ändert weder die Speichervolumina noch die Chat-Grenzen.

### Unabhängige Sicherung

Nur dem Sicherungsprozess die folgenden vier Werte bereitstellen. Bei BACKUP_ROUTE=railway ist das der Cloud-Dienst, bei worker ein eigener Prozess mit LUKAS_FILES_ROLE=backup und dem Einstieg `node services/cloud/dist/vault.mjs`. Der Worker braucht Zugriff auf den Bestand zum Lesen und eine private Datenbankverbindung. Keine öffentliche Route öffnen. Im separaten Modus können die Backup-Secrets vom Cloud-Dienst entfernt werden.

- LUKAS_FILES_BACKUP_BUCKET ist ein privater Scaleway-Bucket in fr-par unter einem getrennten Zugang.
- LUKAS_FILES_BACKUP_KEY und LUKAS_FILES_BACKUP_SECRET gehören ausschließlich zu diesem Bucket.
- LUKAS_FILES_BACKUP_AES enthält einen separat erzeugten zufälligen 32-Byte-Schlüssel als 64 Hexzeichen. Getrennt sichern. Schlüsselwechsel erfordert einen neuen gesicherten Bestand oder die Aufbewahrung des alten Schlüssels mit Zuordnung zur Sicherung.

Ein Worker pro Bestand kopiert fehlende Blöcke in begrenzten Durchläufen. Nur vollständig importierte Dateien kommen in das tägliche Verzeichnis. Die erste Vollsicherung kann mehrere Durchläufe und bei großen Beständen mehrere Tage dauern. Erst der Marker complete macht einen Stand wiederherstellbar. Die Teile werden vor dem Schreiben auf Integrität geprüft und samt Metadaten pfadgebunden mit AES-256-GCM verschlüsselt. Blöcke gehen direkt nach Glacier, Verzeichnisse bleiben im Standardspeicher. Ein eigener Löschjob entfernt verwaiste Sicherungsblöcke frühestens 32 Tage nach dem Ausscheiden und nur nach einer erfolgreichen Sicherung innerhalb der letzten 48 Stunden.

Am Ziel ausschließlich für `vault-backup/v1/snapshots/` eine Ablaufregel von 30 Tagen einrichten. Für `vault-backup/v1/blocks/` niemals pauschal nach Objektalter löschen. Konten, Chats und andere Tabellen benötigen weiterhin die bestehenden separaten PostgreSQL-Sicherungen. Ein gelöschtes Konto oder ein späterer Löschauftrag darf beim Wiederanlauf nicht wieder freigeschaltet werden.

Wiederanlauf in einer isolierten Umgebung vorbereiten. Eine passende Datenbanksicherung wählen, den vollständigen Verzeichnisstand aus snapshots/ID/complete und den nummerierten Seiten 0 bis pages−1 laden. Die Funktion openVaultCopy erhält den Pfad relativ zu vault-backup/v1/. Anhand der object_id die zugehörigen Glacier-Blöcke zur Wiederherstellung anfordern. Latenz und Abrufkosten berücksichtigen. Jeden Block mit openVaultCopy und anschließend unpack einschließlich SHA-256 prüfen. Die ursprünglichen gepackten Bytes, Slotreihenfolge und Datenbankzuordnung wiederherstellen. Kontentrennung, nachträgliche Löschungen und Vollständigkeit vor einer getrennt freizugebenden Umschaltung abgleichen. Der Worker spielt keine Daten automatisch in die Produktion zurück.

### Optionaler Wechsel der Speicherklasse

LUKAS_FILES_ARCHIVE=active erst nach Freigabe und isoliertem Nachweis des Kopierverhaltens einschalten. Das Profil verwendet GLACIER_IR auf dem .io-Endpunkt. Ein Block ab 128 KiB mit bekannter Größe und Sicherung wird nur dann im selben Bucket umklassifiziert, wenn alle Verweise fertig und seit 90 Tagen ungenutzt sind. Eine erneute Prüfung erfolgt unter der Kontosperre. Der Schlüssel bleibt gleich. Erst HEAD mit bestätigter Klasse und Länge führt zur günstigen Preisannahme. Ohne Bestätigung bleibt die Standardannahme. Ein Abruf entfernt die Archivmarkierung der Datei. Der physische Block ist direkt lesbar und verbleibt in Active Archive, um einen kostenpflichtigen Rückwechsel zu vermeiden. Mehrfache Abrufe können dadurch teurer werden. Der Kostenzähler berücksichtigt Abrufe und die verbleibende Mindestberechnung von 2.190 Stunden bei Löschung. Abschalten beendet nur weitere Klassenwechsel.

### Zwei optionale Übertragungsserver

Bei mehr als etwa 400 GB monatlichem Railway-Ausgang zunächst die Messwerte und Gesamtkosten vergleichen. Die Umschaltung erfolgt manuell. Auf allen beteiligten Instanzen LUKAS_FILES_TRANSFER=pair setzen. Zwei private EU-Prozesse starten nach der Migration mit `node services/cloud/dist/vault.mjs` und LUKAS_FILES_ROLE=transfer. Sie erhalten nur DATABASE_URL über einen geschützten Kanal sowie das Hauptspeicherprofil mit eingeschränkten Berechtigungen. Keine Sicherungs-, KI- oder Signierschlüssel verteilen. Nur der eigene TLS-Eingang darf den Port erreichen. vault.Caddyfile.example zeigt die Pfadaufteilung am bestehenden Host. Der Eingang muss vor Railway liegen. Keine Zugriffstokens protokollieren.

Nur GET und PUT einzelner Blöcke mit Bearer-Anmeldung laufen über den Dateidienst. Derselbe Sitzungsabgleich und die kontoabhängigen SQL-Abfragen bleiben aktiv. Hochladen beginnt weiterhin mit einer Reservierung auf dem Cloud-Dienst und endet dort mit einer erneuten Prüfung. Bei Rücknahme zuerst die Routen zurückstellen, laufende Übertragungen abschließen und danach die Gebührenkonfiguration ändern. Keine automatischen Schreibwiederholungen am Proxy.

### Kosten und Betrieb

Die Berechnungsbasis steht in [der Pooldokumentation](../../docs/flexible-pool.md). Unter owner/outcomes zeigt vault getrennt den Zeitpunkt der letzten Sicherung, physische Bytes, die noch geschätzten Altbestände, Übertragungen und die bereits im Journal enthaltene Kostenprojektion. Fehlende oder alte Sicherungen, liegengebliebene Löschungen und fehlgeschlagene Messläufe im Betrieb überwachen. Ein Budgeteintrag für Sicherungen beweist keine erfolgreiche Sicherung. Betrieb zunächst mit synthetischen Konten, getrennten Buckets und gesonderter Freigabe für mögliche Gebühren erproben.

Preisquellen vom 02.01.2027 sind [OVHcloud](https://www.ovhcloud.com/en-ie/public-cloud/prices/), [Scaleway](https://www.scaleway.com/en/pricing/storage/), [Railway](https://docs.railway.com/pricing/plans) und [Hetzner](https://www.hetzner.com/cloud/).
