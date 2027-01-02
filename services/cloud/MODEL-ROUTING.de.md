# Cloud-Chat und Modelle

Die gemeinsame Auswahl greift bei jeder neuen Cloud-Anfrage. Einladungen verweisen nur auf Konto und Tarif. Bestehende Konten brauchen keinen neuen Code.

- Der Server nutzt für den normalen Chat die konfigurierten Anbieter. Die vorgesehenen Schlüssel heißen `AI_INTEGRATIONS_OPENAI_API_KEY`, `ANTHROPIC_API_KEY` und `GEMINI_API_KEY`. Nur für Kundendaten freigegebene Projekte verwenden. Keine Zugangsdaten ins Repository oder in die App legen.
- Die Modellkennungen stammen aus der Preisliste des Projekts. Vor dem Einsatz Kontozugriff und Preise je Modell bestätigen. Ein konfigurierter Schlüssel allein belegt den Modellzugriff nicht.
- Das Freischalten eines unterstützten Anbieters erfolgt über die Serverumgebung. Nach Übernahme der Konfiguration werden geeignete Modelle bei der nächsten Anfrage berücksichtigt. Explizite Modell-Listen, regionale Grenzen und vorhandene Freigaben bleiben wirksam. Im Store-Modus kann die geänderte Empfängerliste eine erneute KI-Freigabe erfordern.
- Profil, Tarif und Fähigkeiten grenzen die Kandidaten ein. Vergleichsdaten pro Aufgabe, technische Ausfälle, Latenz und Preis beeinflussen die Bewertung. Ein Ausfall belastet das Modell vorübergehend je Prozess. Eine manuelle Modellwahl, eigene Schlüssel, besondere Medienpfade und kurze Hilfsaufträge haben jeweils eigene Grenzen.
- Bei einer Installationsprüfung bleiben Werkzeuge auf Lesezugriffe beschränkt. Eine weiterführende Analyse kann einen Folgeauftrag erfordern. Es werden keine versandten Aktionen wiederholt.
- Das Ausweichen gilt für technische Fehler und leere Antworten mit verfügbarem Ersatz und Budget. Abbruch, Richtlinien, fehlende Mittel und unklare Aktionen dürfen keinen weiteren Anbieteraufruf auslösen.
- Weitere Anbieter mit anderem Protokoll benötigen eine eigene Integration. Unbekannte Modelle ohne belastbare Preise dürfen nicht automatisch abrechnen.

Für die Abnahme sind simulierte Ausfälle, Leerausgabe, gesperrte Anbieter, Abbruch, nicht unterstützte Medien und parallele Reservierungen je Tarif vorgesehen. Erst mit separat freigegebenen Live-Anfragen lässt sich echter Zugriff belegen.
