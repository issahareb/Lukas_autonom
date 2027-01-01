<!-- SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me> -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# MCP-Verbindungen für Skills

Eine Anleitung kann `Requires: mcp:atlas`, `MCP-Server: atlas` oder einen Werkzeugnamen wie `mcp__atlas__search` enthalten. Erfolgreich beobachtete Kennungen können dieselbe Aufgabe übernehmen. Die Erkennung gilt für eigene, gelernte und importierte Skills im interaktiven Chat. Die bisherigen Regeln für die Auswahl importierter Skills gelten weiterhin.

## Was selbstständig läuft

- Personal sucht im vorhandenen MCP-Verzeichnis nach einer eindeutigen Verbindung. Neue bekannte HTTPS-Dienste werden im Dashboard registriert. Sie starten mit den ausdrücklich eingerichteten Leserechten oder ohne Werkzeugrechte. Bei OAuth bleibt die Anmeldung im Dashboard. Eine bestehende Registrierung wird nicht durch eine zweite Verbindung oder eine neue Rechtevergabe ersetzt.
- Die Cloud verwendet eigene Verbindungen je Chat-Auftrag. Für öffentliche HTTPS-Server führt sie einen anonymen MCP-Verbindungsaufbau und die Werkzeugabfrage durch. Sie übernimmt keine Betreiber-Tokens aus Personal. Authentifizierungspflichtige Cloud-Dienste melden `login_required`. Dieser Weg unterstützt noch keine persönliche OAuth-Anmeldung in der Cloud.
- Für lokale Standard-Ein-/Ausgabe (stdio) kann die Cloud vertrauenswürdige, fest versionierte Pakete auf dem isolierten Rechner des Kontos einrichten. Auf einem neuen Rechner wird zuerst nach der exakten Version gesucht. Nur bei fehlender Installation folgt ein Installationsversuch. Der Rechner kann dafür anlaufen und Kontingent verbrauchen. Die Installation nutzt ein eigenes Verzeichnis und einen getrennten Systembenutzer. Der Prozess läuft ohne Netz, unter dem Arbeitsbenutzer, nur während der Abfrage. Er hat Zugriff auf dessen Arbeitsdateien. Personal nutzt für lokale Dienste seine bereits registrierten MCP-Endpunkte, keinen automatischen Start auf dem Host.
- Beim normalen Einsatz bleiben Serverkennung und erfolgreich verwendete Werkzeugnamen an die Skill-Version gebunden. Die Laufzeit verhandelt den Werkzeugkatalog erneut. Eine Rückfrage wie „Prüfen“ startet weder eine Installation noch eine neue Registrierung. `configured_unverified` bedeutet, dass eine Definition vorliegt und die Verbindung in dieser Antwort nicht hergestellt wurde.

## Vertrauenswürdige Quellen

Die optionale Servervariable `LUKAS_SKILL_MCP` enthält eine JSON-Liste. Nur der Betreiber pflegt diese Liste. Die nachfolgenden Einträge sind synthetische Beispiele, keine installierbare Konfiguration.

```json
[
  {"id":"atlas","url":"https://docs.example.invalid/mcp","read":["search"]},
  {"id":"paper","source":"pip","pkg":"example-mcp==1.0.0","bin":"example","read":["search"]},
  {"id":"sketch","source":"npm","pkg":"@example/sketch@1.2.3","bin":"sketch","read":["get_info"]}
]
```

Ohne Eintrag dienen die bekannten Anbieter aus dem bestehenden App-Verzeichnis zur Erkennung ihrer Endpunkte. Das erteilt keine Cloud-Werkzeugrechte. Für einen konkreten externen Dienst muss die URL mit dem Anbietereintrag übereinstimmen. Andere Adressen müssen öffentlich per HTTPS erreichbar sein und dürfen keine Zugangsdaten, variablen Pfade, URL-Parameter oder Weiterleitungen benötigen. Verfügbare Werkzeuge werden live abgefragt. Für öffentliche Lesezugriffe muss das Werkzeug in `read` stehen und als lesend angekündigt sein. Ein Beispiel für einen dokumentierten öffentlichen Endpunkt ist [Microsoft Learn](https://learn.microsoft.com/en-us/training/support/mcp-developer-reference). Es gibt keine automatische Freigabe für diesen Dienst.

Für stdio nur geprüfte, kostenfreie Lesewerkzeuge ohne zusätzliche Kommandozeilenargumente eintragen. Das Freigeben eines Pakets erlaubt dessen Ausführung. Die Versionsbindung des Hauptpakets ersetzt keine Prüfung seiner Abhängigkeiten. npm-Installationsskripte sind deaktiviert. pip akzeptiert ausschließlich Binärpakete. Für eine neue Version muss der Betreiber den Eintrag ändern. Ein Skill kann keine Adresse, Berechtigung, Paketversion oder Startoption in diese Liste schreiben.

## Wann eine Entscheidung erforderlich ist

- Neue Kontorechte, OAuth und zusätzliche Werkzeuge bleiben im bestehenden Freigabeweg. Ein abgeschalteter oder mehrdeutiger Eintrag wird nicht reaktiviert.
- Die Cloud kann freigegebene lokale Lesezugriffe und anonyme öffentliche Lesezugriffe ohne Parameter direkt ausführen. Für externe Anfragen mit Parametern zeigt die iPhone-App Zieladresse, Werkzeug und vollständige Argumente. Der Empfänger könnte sonst private Informationen erhalten. Eine Zustimmung gilt einmal für genau diesen Aufruf. Bei Ablehnung bleibt der Empfänger für weitere Datenübertragungen in dieser Antwort gesperrt.
- Der automatische Cloud-Pfad führt keine externen Schreibaktionen oder Käufe aus. Beliebige Paketinstallationen behalten ihre Einmalfreigabe. Unbekannte Server melden `trusted_registration_required`. Keine Zugangsdaten in Anleitungen, Chat oder Serverliste eintragen.
- `LUKAS_MCP_ACCESS=off` unterbindet die neue automatische Einrichtung. Bei `local` oder im isolierten Workspace bleiben die vorhandenen Beschränkungen bestehen. Für die spätere Integration mit den optionalen Modulen müssen lokale Werkzeuge an die Rechnergruppe und öffentliche Verbindungen an die Webgruppe gebunden bleiben.

## Spätere Integration

Synthetische Fälle stehen in `tests/skill-requirements.test.mjs`, `tests/skill-connections.test.mjs` und der Cloud-Testsuite. Vor einer produktiven Aktivierung sind unter anderem die Freigabekarte auf dem iPhone, der Anmeldeweg, der Abbruch laufender Verbindungen, Rechnerkosten, das Verhalten bei widerrufenen Rechten und konkurrierende Registrierungen zu beurteilen. Dieses Dokument enthält keine Aussage über bestandene Prüfungen.
