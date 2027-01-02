# ChatGPT-Abo in der gemeinsamen Cloud

Der Worker und ein separat betreibbarer Lukas-Dienst für die Anbieteranbindung nutzen ein internes, signiertes Protokoll. Die beiden HTTP-Pfade unten gehören zu Lukas. OpenAI muss diese Schnittstelle nicht implementieren. Der Dienst bleibt ohne die beiden ausdrücklich eingestellten Schalter, getrennte Schlüssel und einen Anbieteradapter gesperrt.

## Was nach der Freigabe noch vom Anbieter abhängt

Die tatsächliche Autorisierung und die Modellausführung müssen dem freigegebenen Verfahren entsprechen. Dafür gibt es in [plan-broker.ts](../cloud/src/plan-broker.ts) die Schnittstelle `ApprovedPlanVendor`. Eine Anmeldung am iPhone, ein gewöhnlicher API-Schlüssel oder ein gesetzter Schalter belegen keine solche Berechtigung. Der Entwurf enthält weder eine erfundene Anbieteradresse noch eine produktive Anbieterberechtigung.

[plan-responses-vendor.ts](../cloud/src/plan-responses-vendor.ts) implementiert `ApprovedPlanVendor` für den Fall, dass die Freigabe das dokumentierte [Responses-Format](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) einschließt. Der Adapter baut die Anfrage mit dem benötigten Verlauf, `store: false`, `stream: true` und dem Funktionsnamensraum `lukas`. Er verwertet erst das abgeschlossene Ereignis `response.completed`. Abbrüche, unvollständige Ausgaben und unbekannte Werkzeuge ergeben keinen zweiten Versuch. [Der öffentlich dokumentierte Ablauf](https://developers.openai.com/siwc/token-sharing-open-source/) beschreibt selbst betriebene Umgebungen. Die Bedingungen des genehmigten Cloud-Verfahrens sind vor Einsatz des Adapters abzugleichen.

Die verbleibende Schnittstelle `ApprovedGrantSource` umfasst zwei Methoden.

- `inspect(permission, signal)` prüft die Berechtigung der Installation und die eigenständig autorisierte Zuordnung des jeweiligen Lukas-Kontos zu einem Abo. Auf Widerruf, Ablauf oder Zweifel mit `undefined` antworten. Andernfalls genau die Felder `account` (Lukas-UUID), `link` (lokale, undurchsichtige UUID), `version` (positive ganze Zahl), `billing` (`chatgpt_subscription_only`), `cloud` (`true`), `expiresAt` (Unixzeit in Millisekunden) und `models` (zugelassene Modellnamen) liefern. Bei einer neuen Verknüpfung die Version oder Link-ID wechseln. Die erste Kontoverknüpfung gehört zum genehmigten Verfahren. Für jede Modellanfrage muss das konkrete Modell verfügbar sein.
- `dispatch(permission, expected, request)` prüft unmittelbar vor der Übermittlung Konto, Link, Version, Berechtigung und Kontingent. Ausschließlich das genehmigte Verfahren darf die noch unautorisierte `Request` authentifizieren und einmal absenden. Den Abbruch über `request.signal` beachten, Weiterleitungen und automatische Wiederholung deaktivieren und die unveränderte Streaming-`Response` zurückgeben. Falls unterstützt, `permission.idempotencyKey` für den Ausführungsschutz verwenden. Keine alternative Abrechnung. Zugangsdaten verlassen die autorisierte Integration nicht.

Der private iPhone-Zugang bleibt auf dem Gerät. Die bestehende Freigabe einzelner Lukas-Werkzeuge gilt unabhängig von der Modellabrechnung.

## Konfiguration

| Worker | Getrennter Broker | Wert |
| --- | --- | --- |
| `LUKAS_CLOUD_PLAN_ENABLED` | `LUKAS_BROKER_PLAN_ENABLED` | Jeweils nur `on` aktiviert die betreffende Komponente |
| `LUKAS_CLOUD_PLAN_ORIGIN` | `LUKAS_BROKER_PLAN_ORIGIN` | Genau ein freigegebener HTTPS-Ursprung des Brokers mit kleingeschriebenem DNS-Namen, ohne Pfad, Port, abschließenden Schrägstrich oder Parameter |
| `LUKAS_CLOUD_PLAN_CLIENT` | `LUKAS_BROKER_PLAN_CLIENT` | Dieselbe eindeutige Kennung dieser Installation, maximal 256 Zeichen aus Buchstaben, Ziffern, Punkt, Unterstrich, Doppelpunkt und Bindestrich |
| `LUKAS_CLOUD_PLAN_MODELS` | `LUKAS_BROKER_PLAN_MODELS` | Dieselbe kommagetrennte Liste ausdrücklich zugelassener Modellnamen, ohne Platzhalter |
| `LUKAS_CLOUD_PLAN_SIGNING_KEY` | `LUKAS_BROKER_PLAN_SIGNING_KEY` | Je ein eigener privater Ed25519-Schlüssel im PKCS#8-PEM-Format im jeweiligen Secret Store |
| `LUKAS_CLOUD_PLAN_BROKER_KEY` | `LUKAS_BROKER_PLAN_CLIENT_KEY` | Nur der öffentliche Ed25519-Schlüssel der jeweils anderen Seite im SPKI-PEM-Format |

Keine Schlüssel, Auftragsinhalte, HTTP-Header und signierten Belege protokollieren. Die privaten Schlüssel dürfen den jeweiligen Dienst nicht verlassen. Die ausgehende Verbindung des Workers auf den freigegebenen Broker beschränken. Der Worker akzeptiert keine Weiterleitungen.

## Betrieb des Brokers

Der separate Einstieg [plan-broker-service.ts](../cloud/src/plan-broker-service.ts) lädt ausschließlich das im selben Ordner fest installierte und geprüfte Modul `approved-plan-grants.mjs`. Es ist bis zur genehmigten Integration bewusst nicht enthalten. Das Modul muss `createApprovedGrantSource()` exportieren und die oben beschriebene Schnittstelle bereitstellen. Das vollständige Modul in ein einzelnes geprüftes Paket bündeln und im schreibgeschützten Dienstabbild installieren.

Zusätzliche Einstellungen nur für den separaten Dienst

| Variable | Wert |
| --- | --- |
| `LUKAS_BROKER_PLAN_MODULE_SHA256` | SHA-256 der geprüften Moduldatei als 64 kleine Hexadezimalzeichen |
| `LUKAS_BROKER_PLAN_DATABASE_URL` | Eigene PostgreSQL-Verbindung für die Belege |
| `LUKAS_BROKER_PLAN_PORT` | Lokaler Port für den TLS-Reverse-Proxy |

Nach Freigabe und Einrichtung aus dem Projektstamm mit `node --import tsx services/cloud/src/plan-broker-service.ts` starten. Ohne Schalter endet der Prozess ohne Listener. Fehlende Konfiguration, fehlendes Modul oder ein anderer Dateiinhalt stoppen den Start. Der Dienst lauscht nur auf `127.0.0.1`. Vor dem Dienst TLS, begrenzte Eingangsverbindungen, Zeitlimits und maximal 32 MiB Anfragegröße einrichten. Rohdaten einschließlich des Authorization-Headers unverändert durchreichen. Die Lukas-App startet den Broker nicht selbst.

Dem Broker eine eigene PostgreSQL-Datenbank oder ein isoliertes Schema und einen Pool mit automatischer Bestätigung einzelner Anweisungen geben. Beim ersten konfigurierten Start legt er `plan_broker_receipts` samt Ablaufindex an. Alle Instanzen derselben Installation müssen diese Tabelle teilen. Darin stehen nur Hashwerte und Ablaufzeiten. Einmalige Anfragen bleiben zwei Minuten gesperrt, die Kontobindung je Auftrag und verbrauchte Modellschritte 48 Stunden. Der Dienst räumt abgelaufene Einträge bei weiteren gültig signierten Anfragen auf. Ein fehlendes Ergebnis nach einem Versand ist kein Anlass, den Beleg zu löschen oder den Schritt zu wiederholen.

1. `POST /v1/plan/authorize` prüft eine frische, höchstens 60 Sekunden gültige signierte Anfrage. Verfügbarkeit, Aufnahme des Auftrags und jeder einzelne Schritt haben eigene Berechtigungen. Vorab werden nur Kennungen, Modellangaben und für den Schritt ein Hash der vorgesehenen Anfrage übertragen. Die erste Aufnahme bindet Konto, Auftrag, Unterhaltung, Nachricht, Modell und Zuordnung im Broker.
2. `POST /v1/plan/execute` akzeptiert ausschließlich den passenden signierten Schritt einschließlich der Antwort vom ersten Endpunkt. Inhalt, Revision und Ausführungsschlüssel müssen übereinstimmen. Ein eindeutiger Datenbankeintrag sperrt parallele oder spätere Wiederholungen vor dem Modellaufruf. Ein Widerruf oder Kontowechsel verhindert die weitere Ausführung.
3. Der Worker akzeptiert ausschließlich eine frische signierte Antwort für seine konkrete Anfrage und das richtige Konto. Unbekannte Funktionen, doppelte Aufrufkennungen, abweichende Abrechnung und unklare Antworten führen zum Abbruch.

Anschließend die [Anleitung zur Aktivierung](PLAN-ACTIVATION.md) verwenden. Die Freischaltung im Betrieb bleibt eine getrennte Entscheidung.
