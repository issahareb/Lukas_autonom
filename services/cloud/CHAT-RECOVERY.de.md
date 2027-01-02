# Lang laufende Chats

Ein normaler Chat in Cloud oder Personal braucht kein Projekt. Der Server
bearbeitet die angenommene Frage weiter, wenn das Handy die Verbindung trennt.
Der normale Dialog endet nach einer Antwort, einem Stopp, bei fehlendem
Kontingent oder wenn eine Entscheidung nötig ist. Die bisherige feste Grenze
für die Anzahl der Runden entfällt. Wiederholt identische Aufrufe mit identischem
Ergebnis können den Lauf anhalten. Einzelne Anbieteranfragen, Freigaben,
Sitzungen und technische Schutzfristen behalten ihre eigenen Grenzen.

## Was ein Neustart erhält

- Die Datenbank speichert die Frage und ihren laufenden Auftrag gemeinsam.
  Die fertige Antwort und das Entfernen des laufenden Auftrags gehören ebenfalls
  zusammen. Weitere Instanzen erkennen den laufenden Chat.
- Der Server erneuert seinen Anspruch alle acht Sekunden. Nach 35 Sekunden
  ohne Erneuerung kann eine Instanz den Chat übernehmen. Der Dienst sucht alle
  vier Sekunden nach verwaisten Aufträgen. Die Frist begrenzt die Ausfallzeit
  unter normalen Betriebsbedingungen, nicht die Dauer einer Aufgabe.
- Nach dem Neustart liest Lukas die ursprüngliche Frage, die gespeicherte
  Historie und die verfügbaren Werkzeugbelege. Noch laufende Modellantworten
  können neu berechnet werden. Angefangene Ausgaben, offene Seiten im Browser
  und unbestätigte Nachträge im Arbeitsspeicher sind keine Wiederherstellungspunkte.
- Die Cloud hält die letzten zwölf gekürzten Beobachtungen. Bestimmte Inhalte
  wie Terminal-, Formular- und MCP-Ausgaben werden dabei ausgeblendet.
  Gespeicherte Aktionsbelege sind an Konto, Unterhaltung und Frage gebunden.
  Tarifgrenzen und die Reservierungen aus #316 gelten auch bei Wiederaufnahme.
  Ein neuer Modellversuch erhält eine eigene Buchungskennung.
- Personal verwendet das bestehende Arbeitsjournal. Ein verknüpfter Beleg
  muss zu Werkzeug, Fingerabdruck und Unterhaltung passen. Ein offener
  Schreibvorgang ohne Bestätigung führt zur Pause. Eingebundene persönliche
  Modellanbieter und deren Ausgabenregeln bleiben unverändert.

## Grenzen und Voraussetzungen

Die Cloud legt die Tabellen beim Start im Cloud-Schema an. Personal benötigt
die additive Migration `0060_active_chats`, aktiviertes Arbeitsjournal und eine
Instanz mit Hintergrundarbeit. Ein Neustart über diese Versionsgrenze kann
ältere, rein im Arbeitsspeicher laufende Chats nicht nachträglich übernehmen.

Bei einem Wechsel von Zugriff, Konto oder Projekt dürfen alte Freigaben keine
neue Aktion autorisieren. Personal pausiert nach einem Neustart bei einem
gebundenen Rechnerzugang, einer Einmalfreigabe, einer Telefonfreigabe,
einer Meldung oder einer laufenden Videoanalyse. In der Cloud erfordern
ungeklärte Aktionen und noch nicht übergebene Dateien eine Prüfung.
Ein expliziter Stopp und der Notstopp bleiben wirksam. Für eigene
Projektkopien, Terminal-Wiederanbindung und Projektstände gibt es weiter
die [Projektaufträge](PROJECTS.de.md).

## Lokale Simulation

`node --experimental-transform-types services/cloud/chat-lifecycle.mjs`
prüft Laufzeit, Kontext, Übernahme, Abbruch und Aktionsbelege mit simulierten
Diensten. Für die spätere Integrationsprüfung in einer isolierten Datenbank
zwei Serverprozesse starten, den ersten während eines Lesevorgangs und
anschließend nach einem bestätigten Schreibvorgang beenden. Im selben
Chat jeweils eine Nutzerfrage und eine Antwort erwarten. Bei fehlendem
Beleg darf keine zweite Ausführung erfolgen. Dazu getrennte Fälle für
Kontingentende, gesperrte Unterhaltung und Notstopp prüfen.
