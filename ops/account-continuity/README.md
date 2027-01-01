# Betreiberwechsel ohne leeres Gedächtnis

Für einen Umzug von Personal ins bestehende Cloud-Konto gilt [Vollständige Übernahme vorbereiten](MOVE.md). Für laufenden Lesezugriff gilt [Persönlichen Server verbinden](PERSONAL-LINK.md). Der folgende Ablauf betrifft den Wechsel einer Cloud-Anmeldeadresse.

Entwurf für den Betrieb. Ein Wechsel der E-Mail-Adresse ist keine Datenübernahme.
Dieses Verzeichnis fügt weder eine Route noch eine Startmigration hinzu. Es enthält
ein ausschließlich lesendes Inventar für isolierte Wiederherstellungen und einen
[Ablauf mit Rückweg](PLAN.md). Es erzeugt keine Konten und verschickt keine Nachrichten.

## Zwei getrennte Datenbestände

| Bereich | Persönliche Instanz | Cloud |
| --- | --- | --- |
| Zugriff | Privater Bearer-Zugang, kein Cloud-Login. `lukas_profil.kontakt_email` ist ein Kontaktfeld. | `cloud.accounts.id` ist die dauerhafte UUID. `identities(provider,subject)` verweist auf sie. `accounts.email` dient als Kontaktfeld. |
| Erinnerungen | `lukas_memories` mit Gültigkeit und Ersetzungen, `lukas_claims` mit Quelle, Beleg, Status und Episode, `lukas_episodes`, `lukas_actions`, `lukas_strategies`, `lukas_erfahrungen`, `lukas_known_agents` | `facts.account_id` und `accounts.profile`. Die Faktenliste kann die zeitliche Gültigkeit und Belege des persönlichen Gedächtnisses nicht vollständig darstellen. |
| Gespräche | `lukas_conversations` mit Nachrichten, Werkzeugschritten, Lesestand und `lukas_source_marks` | `conversations.account_id` → `messages.conversation_id`. Zugeordnete Karten haben eigenen Ablauf. |
| Dateien | `lukas_attachments` mit optionalem Nachrichtenbezug, Herkunft, Base64 oder Marker und geordneten `lukas_attachment_chunks` | `files` mit `bytea`, Gespräch und optionaler Nachricht. Nachricht muss zum selben Gespräch gehören. |
| Lernen | `lukas_skills` einschließlich Versionen, Quelle, Warnungen und Ergebnissen, Tagebuch, Charakter, Emotionen | `learned_skills`, `skill_history`, `skill_uses`, `learning_drafts` mit Verweisen auf Nachrichten, Revisionen und Sichtbarkeit |
| Projekte | `lukas_goals`, Schritte, `lukas_ziel_arbeit`, `lukas_ziel_berichte`, Gruppen, Subagenten, Medienaufträge, Codevorschläge, Arbeitsfortschritt und Daueraufträge | `jobs` → `runs`, `ide_runs`, `computers.account_id` mit externem Checkpoint unter `name`, `computer_work`. Ein Job ersetzt kein vollständiges Ziel. |
| Zugänge | Tresor, MCP, Plugins, Browserprofile, Telefonie und Dienste separat absichern | Sitzungen, Geräte, eigene Schlüssel, Käufe, Kontingente, Einladungen, Empfehlungen und Einwilligungen bleiben auf der UUID. Keine Berechtigungen kopieren. |

Die persönliche Instanz kennt für die meisten dieser Tabellen keine Cloud-UUID.
Auch innerhalb desselben Schemas können Firmenmaterial, fremde Kontakte oder
geteilte Projekte liegen. Die Zuordnung zu einer Instanz ist kein Eigentumsbeleg.
Für den Adresswechsel bleiben beide Bestände zunächst unverändert. Eine gemeinsame
Oberfläche darf erst nach gesonderter Zuordnung Zugriff auf beide Quellen erhalten.

## Inventur einer isolierten Kopie

Erst nach Freigabe zur Wiederherstellung und Prüfung verwenden. Auf einem
abgeschotteten Rechner mit freigegebenem Datenzugriff, deaktiviertem Netz, ohne
App-Start, Jobs, Protokollierung von Parametern, Telemetrie oder Modellzugang arbeiten.
Keine Produktivdaten in Entwicklerumgebungen, Chat, CI, Git oder Cloud-Dateifreigaben.
Nur vertrauenswürdige lokale PostgreSQL-Instanz mit geprüften Basistabellen und ohne
benutzerdefinierte Ausführungslogik verwenden. Keine produktiven Verbindungsdaten laden.

* Node ab 20 und die im Projekt gesperrte `pg`-Abhängigkeit aus `lib/db` verwenden.
  Beide Kopien getrennt bereitstellen. Datenbank und Benutzer beginnen mit `review_`.
  Eigener lokaler Unix-Socket, Port 5432, Peer-Anmeldung, Rolle ohne Schreibrechte,
  Objektbesitz, Superuser oder BYPASSRLS. Nur erforderliche Leserechte erteilen.
  Eine fehlende Berechtigung oder durch RLS verdeckte Zeile führt zum Abbruch.
* Ausschließlich private Standardeingabe mit einem JSON-Objekt aus einem geschützten
  Speicher verwenden. Keine Werte als Argument, in der Shell-Historie oder als Beispiel
  in diesem Verzeichnis hinterlegen. Jeweils `restore` = `isolated-copy`, `scope` =
  `personal` oder `cloud`, `socket` = absolutes Socket-Verzeichnis, `database`, `user`,
  `key` = 32 zufällige Bytes als 64 kleine Hex-Zeichen, `phase` = `before`.
  Den Schlüssel getrennt vom Bericht sichern. Für denselben Vergleich denselben Schlüssel verwenden.
* Bei Cloud zusätzlich `account` = durch bestehende verifizierte Anmeldung unabhängig
  bestätigte UUID, `old` und `next` = normalisierte Adressen. Ohne Zuordnung bleibt der
  Ablauf gesperrt. Kein Ausprobieren von Adressen. `old` und `next` sind Vergleichswerte,
  keine Verifikationsnachweise.
* Aufruf im Repository mit bereits geschützter Ein- und Ausgabe, beispielsweise
  `node ops/account-continuity/inventory.mjs < "$PRIVATE_INPUT" > "$PRIVATE_REPORT"`.
  Pfade außerhalb des Checkouts, private neue Datei je Lauf, umask 077 und keine
  Überschreibung vorhandener Berichte. Nur der lokale Betreiber darf die Berichte sehen.
* Für den Vergleich `phase` auf `linked`, `retired` oder `rollback` setzen und
  `baseline` mit dem unveränderten, separat authentisierten ersten JSON-Bericht
  derselben Quelle belegen. Kein automatischer Vergleich der zwei unterschiedlichen
  Datenmodelle miteinander. Keine neuen Basiswerte bei Abweichungen erzeugen.

### Aussagegrenzen

Das Inventar liest in einer schreibgeschützten, konsistenten Transaktion. Es gibt
nur Zustände, Anzahlen und schlüsselgebundene Prüfsummen aus. Die Sortierung
erhält Mehrfachvorkommen. Gleiche PostgreSQL-Version und Einstellungen verwenden.
Die Prüfung liest auch die gespeicherten Dateiinhalte und prüft bei Videos Teile
und Gesamtprüfsumme. Fehlende ältere Prüfsummen erfordern eine Einzelfallprüfung.
Für große Kopien Speicher, temporären Plattenplatz und Laufzeit vorher dimensionieren.

`INVENTORY_ONLY` und `UNCHANGED_MANIFEST_ONLY` sind keine Freigaben.
`HOLD` oder Exitcode ungleich null bedeutet stoppen. Bei jedem Fehler auch
Teilausgaben verwerfen. Bindung, Inhaberbeweise, Vollständigkeit des Backups,
externe Dateien, Entschlüsselbarkeit, tatsächliche Betreiberrechte und Ausschluss
fremder Inhalte sind gesondert nachzuweisen. Das Werkzeug vergleicht ausgewählte
Wissenstabellen und zählt einige Verknüpfungen. Kurzlebige Zustände wie Sitzungen
bleiben außerhalb des Fingerabdrucks. Bei laufenden Änderungen können sich auch
legitime Unterschiede ergeben. Jede Abweichung einzeln klären. Nur die vollständige
Sicherung bewahrt auch nicht inventarisierte Tabellen und deren Abhängigkeiten.

## Quellstellen

- [Cloud-Anmeldung](../../services/cloud/src/identity.ts), [Betreiberprüfung](../../services/cloud/src/invites.ts), [Konfiguration](../../services/cloud/src/config.ts)
- [Cloud-Schema](../../services/cloud/src/db.ts), [Skill-Verlauf](../../services/cloud/src/community-schema.ts), [Rechner](../../services/cloud/src/computer.ts)
- [Persönliches Schema](../../lib/db/src/schema), [privater Zugang](../../artifacts/api-server/src/middlewares/auth.ts), [Videoformat](../../artifacts/api-server/src/lib/attachment-video.ts)
- [Selektiver persönlicher Export](../../artifacts/api-server/src/lib/backup.ts). Enthält auch Firmenbereiche, lässt Zugangsdaten aus und reicht allein weder als private Übernahme noch als vollständige Sicherung.

## Bestehendes Cloud-Konto an Personal anbinden

Für einen getrennt registrierten Zugang gilt [Persönlichen Server verbinden](PERSONAL-LINK.md). Der Ablauf lässt beide Anmeldungen und die Originaldaten bestehen.
