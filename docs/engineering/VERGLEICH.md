# Architekturvergleich vom 16.12.2026

Quellen sind die verlinkten Projektstände und deren Dokumentation. Keine konkurrierende Runtime lief auf diesem Server. Latenz, Last, Kosten, Erfolgsraten und Mandantenschutz sind damit nicht direkt vergleichbar. Die [veröffentlichten PawBench-Werte](PAWBENCH.md) stammen von den Einreichern. Die folgenden Architekturentscheidungen sind eigenständige Implementierungen. Kein fremder Quellcode wurde übernommen.

## Hermes Agent

[Stand f40cda1, MIT](https://github.com/NousResearch/hermes-agent/tree/f40cda1702fdb63bb2cbd82ec4744b5778a7d0eb) · [Kontextsteuerung](https://github.com/NousResearch/hermes-agent/blob/f40cda1702fdb63bb2cbd82ec4744b5778a7d0eb/agent/context_compressor_durable.py) · [Gedächtnis](https://hermesagent.com/docs/user-guide/features/memory)

Hermes hält kuratierte Nutzer- und Agentenfakten als stabilen Sitzungskontext und durchsucht ältere Sitzungen per Volltext. Skills laden wiederverwendbare Verfahren bei Bedarf. Sperren schützen manuell gepflegte Varianten. Zeitpläne und verschiedene Terminalumgebungen unterstützen längere Arbeit. Die Kontextsteuerung persistiert Fehlerfolgen und Wartezeiten für die Komprimierung. Ein Neustart muss dadurch eine zuvor erfolglose Verdichtung nicht sofort wiederholen.

Für L.U.K.A.S. ist die Trennung von belegten Fakten, Verfahren und laufenden Aktionen besonders relevant. Die neue Enterprise-Revision deaktiviert Änderungen bis zur Prüfung und unterstützt eine Rücknahme. Bei langen Aufträgen bleiben unklare Aktionen im Wiederaufnahmekontext. Offen bleiben persistente Wartezeiten für Providerfehler und ein Vergleich der Ergebnisqualität mit und ohne Skill. Eine Terminalsandbox allein belegt keine Unternehmensgrenzen.

## OpenClaw

[Stand e75bc5d, MIT](https://github.com/openclaw/openclaw/tree/e75bc5deaf859fb436ba5b396aed8bf25ff63547) · [Hybridranking](https://github.com/openclaw/openclaw/blob/e75bc5deaf859fb436ba5b396aed8bf25ff63547/extensions/memory-core/src/memory/hybrid.ts) · [Agentenschleife](https://docs.openclaw.ai/concepts/agent-loop) · [Sandbox](https://docs.openclaw.ai/gateway/sandboxing)

OpenClaw koordiniert Sitzungen, Modellaufrufe und Werkzeugereignisse über ein Gateway. Die Trennung von Sandbox und Werkzeugrichtlinie ermöglicht unterschiedliche Ausführungsorte bei expliziten Rechten. Die Kombination aus Schlüsselwort- und Vektorsuche unterstützt zeitliche Gewichtung und optional eine diversifizierte Auswahl per MMR. Das ist bei vielen ähnlichen Treffern interessant. Der Index und die zusätzliche Bewertung erzeugen Aufwand, dessen Nutzen für unsere Daten offen ist.

L.U.K.A.S. Personal kombiniert bereits mehrere Ranglisten per RRF. Als Nächstes sind Duplikatanteil, Treffer unterschiedlicher Quellen und korrekte Enthaltung getrennt zu messen. Enterprise prüft den Zugriff vor der Suche. Im Benchmark begrenzen Dateiverzeichnis und explizite Werkzeugliste die ausführbaren Aktionen. Eine sichtbare Liste der tatsächlich verfügbaren Werkzeuge pro Sitzung fehlt. Bei Wiederholungen und Komprimierung ist die Wiederherstellung nach externen Nebenwirkungen gesondert zu prüfen.

## QwenPaw

[Stand aa92164, Apache 2.0](https://github.com/agentscope-ai/QwenPaw/tree/aa921642195fb41c0db6eede32a649b5be76e49e) · [Wiederherstellung](https://github.com/agentscope-ai/QwenPaw/blob/aa921642195fb41c0db6eede32a649b5be76e49e/src/qwenpaw/checkpoints/restore.py) · [Konsole](https://github.com/agentscope-ai/QwenPaw/blob/aa921642195fb41c0db6eede32a649b5be76e49e/website/public/docs/console.en.md)

QwenPaw verbindet laufenden Kontext, Verlauf und ReMe. Workspace, Zeitpläne, Freigaben, Skill-Prüfung, Werkzeug- und Dateiregeln sowie MCP und ACP bieten getrennte Kontrollpunkte. Die Wiederherstellung pausiert konkurrierende Arbeit, begrenzt die betroffenen Pfade und hat einen Rückweg bei Fehlern. Mehrbenutzerverwaltung im Hub liefert noch keinen Nachweis über gemeinsam genutzte Datenbanken.

Für L.U.K.A.S. sind Sperren gegen konkurrierende Wiederaufnahme, revisionsgebundene Rücknahme und getrennte Fortschrittsdaten bereits praktisch geprüft. Ein vollständiger Workspace-Rollback einschließlich laufender Jobs fehlt. Bei externen Systemen müssen Belege vor erneutem Versand oder anderen Schreibvorgängen abgeglichen werden.

## Vergleich der tatsächlichen Ausführungspfade

| Fähigkeit | Personal | Enterprise | PawBench |
| --- | --- | --- | --- |
| Steuerung | runLukasTurn, dynamische Werkzeuge | eigene enterprise-runtime mit gemeinsamer Rundenschleife | runLukasTurn mit festem Profil |
| Planung und Korrektur | Arbeitsschleife, Fortschrittsjournal | Workflow-Worker, Duplikatkontrolle, adaptive Suche, separate Prüfung | Schleife aktiv, eigener Systemprompt, kein dauerhaftes Auftragsjournal |
| Werkzeuge | produktabhängige Registry | erlaubte Quellen und Konnektoren | list_dir, read_file, write_file für Text |
| Wissen und Lernen | hybride Suche, Skills und Erfahrungsdaten | autorisierte Dokumente und persönliche Skills | kein produktiver Abruf, keine Übertragung gelernter Verfahren |
| Kosten und Kontext | Token- und Zeitkontrolle, ältere Ergebnisse verdichtet | eigene Nutzungskontrolle und begrenzte Quellausgabe | lokale Modellroute, keine freigegebene kostenpflichtige Route |
| Wiederaufnahme | persistierte Schritte, unklare Aktionen sichtbar | eigene Workflow- und Revisionsdaten | Prüfpunkte für Eingaben, lokale Agentenergebnisse und automatische Bewertung |

Gemeinsamer Code garantiert keine gleichwertige Planung. Eine wirksame nächste Messung wäre derselbe mehrstufige Auftrag mit identischen erlaubten Quellen, identischer Modellroute und getrennten Testdaten in allen drei Pfaden. Die Erfolgsbedingung muss den Inhalt der entstandenen Datei oder Datenbankänderung prüfen. Kein belastbarer Nachweis eines Alleinstellungsmerkmals oder eines Leistungsvorsprungs.
