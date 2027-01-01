# Arbeitsbereich und Skill-Marktplatz

## Was ist enthalten?

Der iPhone-Client und die Cloud-Erweiterung gehören zum selben Quellstand. Für diesen Bereich ist ein angemeldetes Cloud-Konto nötig. Der lokale Editor und die Cloud-IDE werden [separat beschrieben](README.md#iphone-workspace). Die vorhandenen Abonnements bleiben unabhängig vom Verkauf einzelner Skills.

## Bedienung

- In einem angemeldeten Cloud-Konto öffnet der Knopf im Chat den aktuellen Tag. Die Übersicht enthält Aufträge, ungelesene Ergebnisse, bewährte Fähigkeiten, Tagesfolgen, Abzeichen und gemeinsame Ziele. Die Quelle der Tagesfolge sind interaktive Nutzeranfragen. Das Fenster umfasst maximal 366 Tage und die letzten 2.000 aktiven Stunden. Zeitumrechnung erfolgt auf dem Gerät.
- Projekte geben ausschließlich die eingetragenen Aufgaben und Notizen frei. Einladungen verfallen nach einem Tag und gelten einmal. Änderungen prüfen Mitgliedschaft und Versionsnummer. Bei Konflikten den eigenen Entwurf mit der neuen Fassung abgleichen. Ergebnisse oder ganze gespeicherte Gespräche lassen sich als bearbeitete Textkopie für 30 Tage freigeben. Systemtexte, Anhänge und Werkzeugprotokolle sind ausgeschlossen. Öffentlich lesbare Kopien müssen vor der Freigabe auf vertrauliche Inhalte geprüft werden.
- Nachrichten werden durch den Betreiber veröffentlicht. Die App filtert Nachrichten und freigegebene Angebote nach den gewählten Themen. Es gibt keinen externen Nachrichtenabruf.
- Der Editor zeigt eine geordnete Schrittliste mit Vorwärtssprüngen, JSON-Import und -Export sowie einer Vorschau. Die Integrationsvorlagen erstellen überprüfbare Chatentwürfe. Verfügbarkeit konkreter Werkzeuge hängt vom angeschlossenen LUKAS ab. Keine Ausführung fremder Skripte und kein neuer Zugang zu externen Diensten. Das Entwicklerportal unterstützt Veröffentlichung und Übernahme deklarativer Vorlagen. Es ist kein allgemeiner Plug-in-Host.
- Identische Erinnerungen können nach Zustimmung im Hintergrund archiviert werden. Wiederherstellung innerhalb von 30 Tagen pausiert die Bereinigung. Hintergrundlernen erfordert separate Zustimmung, die bestehende Freigabe je privatem Skill und LUKAS_DESK_LEARNING=on. Diese Modellaufrufe würden im Betrieb das Kontingent belasten. Standardmäßig bleibt das Modell im Hintergrund aus.
- Der neue Marktplatz bietet kostenlose und kostenpflichtige Einreichungen mit bis zu vier neu kodierten Beispielbildern. Nur der freigegebene Titel, der öffentliche Schrittentwurf, die Beschreibung und die ausgewählten Bilder gehören ins Angebot. Die Moderation sieht die gesamte Einreichung. Die alte kostenlose Galerie bleibt separat. Automatische Aktualisierungen sind nur für einzeln abonnierte Kopien im neuen Marktplatz möglich. Jede Aktualisierung deaktiviert die automatische Nutzung und widerruft Kopierlinks.

## Serveranbindung

Die Implementierung liegt in [src/workspace](src/workspace). Der Server richtet die Tabellen in der bestehenden Cloud-Datenbank ein. Ein separates Kopier- oder Kompositionsskript entfällt. Der Bilddienst kodiert jedes hochgeladene JPEG mit dem im Container enthaltenen FFmpeg neu. Er verarbeitet nur ein Bild aus der Standardeingabe und begrenzt Pixelzahl, Datenmenge und Laufzeit.

Benötigt werden die bestehende Sitzungsprüfung, geprüfte Betreiberidentitäten, PostgreSQL mit search_path cloud, das Lernmodul und der vorhandene Apple-Signaturprüfer. Der neue Bereich /api/cloud/workspace ist registrierten Konten vorbehalten. Öffentliche Ergebnislinks unter /result sind widerrufbar und liefern ausschließlich maskierten Text. Summen und Experimente werden serverseitig gebildet.

## A/B-Vergleiche

Ohne LUKAS_DESK_TRIAL bleibt die App bei der bisherigen Darstellung. Zusätzlich ist freiwillige Teilnahme im Bereich Wissen und Einstellungen erforderlich. Nur eine Variante je Konto und Versuch. Neue Versuchsreihen benötigen eigene IDs. Die Zuordnung läuft 30 Tage. Der Widerruf entfernt Zuordnung und Ereignisse. Eine neue Zustimmung kann eine neue Zuteilung auslösen.

| Kennung | Vergleich |
|---|---|
| billing-v1 | Bestehende Darstellung gegenüber zusätzlichem Tagesdurchschnitt, echter Jahresersparnis und Einstiegsempfehlung |
| value-v1 | Bestehende Vorteile gegenüber persönlichen Schwerpunkten oder einer Nutzungsübersicht |
| timing-v1 | Bei neuen, teilnehmenden Konten innerhalb des ersten Tages nach Registrierung, nach positivem Ergebnis, ab 80 Prozent Nutzung oder bei gezielter Premium-Nachfrage |
| renewal-v1 | Bestehende Ansicht gegenüber einem Nutzungsrückblick und Tarifvergleich bei aktiven Abos |

Nur die vorhandenen StoreKit-Preise und Laufzeiten verwenden. Kein neues Probeabo, keine Preisänderung und keine simulierte Abo-Pause. Der Betreiber sieht Zuweisungen, Ansichten, Kaufstarts, bestätigte Neukäufe innerhalb von 30 Tagen, Wiederkehr am siebten Tag, aktuell deaktivierte Verlängerungen und durchschnittliche erfasste Anbieterkosten. Historische Rückerstattungen, gelöschte Konten und ein Widerruf können die Kohorten ändern. Kein automatischer Gewinner. Die Kostenkennzahl allein beschreibt keinen Deckungsbeitrag.

## Kauf und Abrechnung

Kostenlos ist die Vorgabe. Für jeden zu verkaufenden Skill muss der Betreiber ein eigenes von Apple freigegebenes, nicht verbrauchbares Einmalkaufprodukt mit dem Präfix digital.hareb.lukas.skill. hinterlegen. Die Zuordnung ist eindeutig und bleibt bei späteren Fassungen stabil. Abos laufen getrennt. LUKAS_SKILL_STORE ist standardmäßig off. Sandbox und Production sind getrennte Konfigurationen und müssen getrennte Datenbanken verwenden. Produkt und Umgebung müssen zur tatsächlichen App passen. Die App liest den Preis von StoreKit. Der Server prüft signierte Transaktionen, Konto, Produkt, Umgebung, Rückerstattung und ältere Wiederholungen. Wiederherstellung ist an das ursprüngliche LUKAS-Konto gebunden. Die Verarbeitung von Apple-Benachrichtigungen muss vor dem Verkaufsstart funktionieren.

Ab dem gemeinsamen Marktplatzstart erhält Hareb Digital sechs Kalendermonate lang 0 %, anschließend 3 %. Die Frist gilt für alle Ersteller zusammen. Der Server speichert den ersten konfigurierten Starttag dauerhaft. Beim Einreichen eines kostenpflichtigen Skills kann der Ersteller je Fassung einen Wunscherlös in Euro nach Gebühren und vor eigenen Steuern angeben. Die iPhone-App zeigt eine Kalkulation. Die Moderation ordnet wie bisher das passende StoreKit-Produkt zu. Eine genehmigte neue Fassung ersetzt das bisherige Ziel. Altversionen ohne Ziel bleiben ausschließlich bei StoreKit.

### Apple-Abrechnung

[settlement.ts](src/workspace/settlement.ts) erhält allein bereits abgeglichene Finanzzeilen. Basis bleibt der von Apple abgerechnete Nettoerlös, nicht der Endkundenpreis. Zusammengesetzte Referenz aus Periode, Bericht und Zeile beibehalten. Für neue Verkäufe ist soldOn im Format YYYY-MM-DD als belegter ursprünglicher Verkaufstag erforderlich. Bei einer verspäteten Meldung wird der damalige Satz angewandt. Berichte an der Aktionsgrenze nach Verkaufsdaten trennen. Fehlt die belegbare Zuordnung, die Position zurückstellen. Kein Ersatz durch Importzeit oder Monatsanfang.

Für eine Rückgabe oder die Rücknahme einer Rückgabe eine eigene Referenz und correctionOf mit der vollständigen Referenz der positiven Ausgangszeile liefern, ohne soldOn. Sammelrückgaben ggf. auf mehrere belegte Ursprünge aufteilen. Erstattungen werden auf den Ausgangsbetrag begrenzt. Je Produkt, Währung und Satz wird kumulativ gerundet. Historische Buchungen ohne Tarifspalte bleiben unverändert in ihrem früheren 10-%-Topf. Schon verarbeitete Referenzen dürfen nicht mit anderen Werten erneut verwendet werden.

Der Apple-Richtpreis kalkuliert beispielhaft mit 19 % deutscher Endkunden-USt. und 30 % Apple-Gebühr, optional 15 % bei tatsächlich geltenden Sonderkonditionen. Storefront, Steuerkategorie, Gebühren und verfügbare Preispunkte können abweichen. Die App ändert nie selbst die Apple-Preisstufen. Zum Aktionsende müssen die Preisstufen separat geplant werden. Die Apple-Finanzberichte und Überweisungen für Apple-Erlöse bleiben administrative Vorgänge. Ein Webkauf erzeugt keine Apple-Finanzzeile.

### Web-Marktplatz mit Stripe Connect

Unter /skills zeigt die Cloud nach Anmeldung die freigegebenen Angebote. Die Anmeldung findet bei LUKAS statt. Der Käufer fordert beim ersten Anmelden selbst einen Code für seine bei LUKAS hinterlegte E-Mail-Adresse an. Für den Shop wird eine Sitzung für zwölf Stunden in einem Secure-, HttpOnly- und SameSite-Lax-Cookie gehalten. Nur ausdrücklich freigegebene Shop-Endpunkte akzeptieren das Cookie mit eigenem Request-Header und bei POST mit passendem Origin. Die restliche Cloud verlangt weiterhin Bearer-Anmeldung. Die öffentliche iPhone-Kaufansicht bleibt bei StoreKit und enthält keine externen Kaufverweise.

- [shop.ts](src/workspace/shop.ts) lädt Stripe.js erst beim Öffnen einer Bestellung. Das Express Checkout Element zeigt Apple Pay und Google Pay bei Geräte-, Browser- und Kontounterstützung. Darunter erscheint das eingebettete Payment Element für Karten. Stripe Link wird in beiden Elementen ausgeschlossen. Es ist kein zusätzliches Stripe-Konto für den Käufer erforderlich. Kartendaten gelangen direkt an Stripe.
- Es gibt keine gehostete Checkout-Weiterleitung. Die Bestätigung nutzt redirect=if_required. Eine Bank kann eine externe Freigabe oder 3-D Secure verlangen. Die Rückkehr führt über /skills/checkout/return zu /skills. Keine Querystrings dieser Rückkehr-URL in Access-Logs oder Analytics erfassen. Nur die Bestell-ID darf für den Rückweg im Tab gespeichert werden. Die Kaufbestätigung mit Referenz erscheint erst nach serverseitiger Bestätigung.
- [payments.ts](src/workspace/payments.ts) erstellt einmalige PaymentIntents mit dem Typ card für das verbundene Konto (Direct Charges). Es werden keine Stripe-Kundendatensätze angelegt, Karten gespeichert oder E-Mail-Belege per receipt_email angefordert. Automatische Stripe-Belege für erfolgreiche Zahlungen und Rückerstattungen sowie Link vor Freischaltung auf den betroffenen Konten in den Dashboard-Einstellungen kontrollieren und bei Bedarf deaktivieren. Banknachrichten und gesetzlich erforderliche Belege sind unabhängig. Die Kaufanzeige ersetzt keine vorgeschriebene Rechnung oder Vertragsbestätigung.
- [pricing.ts](src/workspace/pricing.ts) berechnet ab 1 € den kleinsten Centpreis für den gewünschten Erstellererlös nach kalkulierten Zahlungs- und Plattformgebühren, vor eigenen Steuern. Bei beispielhaft 1,5 % plus 25 Cent ergeben sich für 100 € Zielbetrag 101,78 € zum Start und 104,97 € danach. Die Kostenannahmen gelten pro freigegebenem Verkäufer. Die tatsächliche Gebühr hängt unter anderem von Karte, Land und Vertrag ab. Bei 0 % entfällt application_fee_amount. Anschließend beträgt die Provision 3 % des Web-Endpreises. Für die Apple-Abrechnung zählt der Apple-Nettoerlös.
- Der Zahlungsdienstleister verwaltet die Auszahlung auf das Bankkonto des Erstellers. Das Webjournal enthält den Kaufpreis und die kalkulatorische Provision. Es ist kein zweiter Überweisungsauftrag. Abo-Budgets und Apple-Buchungen bleiben separat.

### Konfiguration für einen späteren Pilotbetrieb

Die Webzahlung bleibt standardmäßig deaktiviert. Getrennte Datenbanken und Zugangsdaten für Sandbox und Produktion vorsehen. Keine Schlüssel in App, Chat, Beispieldateien oder Git hinterlegen.

| Variable | Verwendung |
|---|---|
| LUKAS_SKILL_LAUNCH_UTC | Gemeinsamer erster Verkaufstag, YYYY-MM-DD um 00:00 UTC. Erster Zugriff speichert das Datum je Datenbank. Das Monatsende wird auf den letzten gültigen Tag begrenzt. |
| LUKAS_SKILL_APPLE_BPS | Optional 1500 statt der kalkulatorischen 3000 Basispunkte. |
| LUKAS_SKILL_WEB | Standard aus. Explizit Sandbox oder Production, passend zu LUKAS_SKILL_STORE. |
| LUKAS_SKILL_WEB_ORIGIN | Exakter öffentlicher HTTPS-Origin der Cloud ohne Pfad oder abschließenden Schrägstrich. |
| LUKAS_SKILL_STRIPE_PUBLIC | Veröffentlichbarer Plattformschlüssel für die jeweilige Umgebung. |
| LUKAS_SKILL_STRIPE_SECRET | Geheimer Plattformschlüssel für den Server. |
| LUKAS_SKILL_STRIPE_WEBHOOK | Signaturgeheimnis für den jeweiligen Connect-Endpunkt. |
| LUKAS_SKILL_STRIPE_SELLERS | Serverseitige Zuordnung der LUKAS-Ersteller-UUID zum freigegebenen Stripe-Konto, Anbietername und Gebührenannahmen. |

Schematisches Beispiel mit inaktivem Testeintrag

```json
{
  "00000000-0000-4000-8000-000000000001": {
    "profile": "acct_example",
    "name": "Beispielanbieter",
    "approved": false,
    "costs": {"bps":150,"fixed":25}
  }
}
```

Der Betreiber ordnet im Pilot ein bestehendes verbundenes Verkäuferkonto nach Identitäts-, Steuer- und Vertragsfreigabe manuell zu. Verkäufer-Onboarding und Stripe-Dashboard bleiben außerhalb des Käufer-Checkouts. Der Server verlangt aktive Kartenannahme, charges_enabled und payouts_enabled. Vor dem ersten Verkauf die Domain für Wallets auf den betreffenden verbundenen Konten registrieren. Konto, Währung, Preis und Plattformanteil kommen ausschließlich vom Server. Den Rechtsrahmen für Verkäufe, Kundendokumente, Widerruf, Steuern, Verkäuferbedingungen und Gebühren vor Echtgeldbetrieb festlegen.

### Zahlungsstatus und Rückabwicklung

1. Im späteren Betrieb für Ereignisse auf verbundenen Konten den Snapshot-Webhook POST /skills/events/stripe einrichten. Mindestens payment_intent.succeeded, payment_intent.payment_failed, payment_intent.canceled, charge.refunded, charge.dispute.created, charge.dispute.updated und charge.dispute.closed abonnieren. Test- und Livezustellung getrennt halten.
2. [stripe-events.ts](src/workspace/stripe-events.ts) verifiziert Zeitstempel und Signatur auf dem unveränderten Request-Body vor der JSON-Middleware. Je Connect-Konto, Umgebung und PaymentIntent sind nur passende LUKAS-Aufträge relevant. Das Ereignis stößt einen erneuten Abruf an. Eine Clientantwort oder die Rückkehrseite allein schaltet keinen Skill frei.
3. [checkout.ts](src/workspace/checkout.ts) bindet pro Käufer und Angebot einen aktiven Auftrag an genau ein Verkäuferkonto und eine Edition. Checkout-Secrets werden nur dem Käufer für den aktuellen Vorgang übermittelt und nie als URL oder in der Datenbank hinterlegt. Bei einem abgebrochenen Formular dient derselbe Intent zum Fortsetzen. Vor einer Preisänderung muss Stripe die Stornierung eines veralteten offenen Intents bestätigen. Nach unsicherer Erstellung nur mit identischem Schlüssel und unveränderten Daten im sicheren Wiederholungsfenster fortsetzen. Ältere unklare Vorgänge im Anbieter-Dashboard anhand der Bestell-ID klären. Niemals blind ein zweites Mal belasten.
4. Eine bestätigte Teilrückgabe reduziert den Erlös, eine vollständige Rückgabe oder ein voller aktiver Chargeback sperrt das zugehörige Kaufrecht. Ein gewonnenes Verfahren kann den Anspruch wiederherstellen. Weitere gültige Kaufrechte bleiben erhalten. Die aktuelle Anbieterhistorie und eine Versionssperre verhindern doppelte Buchungen. Der Webverkauf kann gestoppt werden. Für nachlaufende Meldungen die Store-Umgebung, Connect-Zugriff und Webhook-Schlüssel erhalten.
5. Die Plattformprovision wird bei Direct Charges nicht in jedem Fall automatisch zurückgebucht. Bei Erstattungen die zugehörige Gebührenrückgabe bei Stripe veranlassen und mit dem Journal abgleichen. Diese Version löst weder Erstattungen noch Banküberweisungen selbst aus.

Dokumentation zu [Direct Charges](https://docs.stripe.com/connect/direct-charges), [Zahlungsdomains](https://docs.stripe.com/payments/payment-methods/pmd-registration), [Wallets](https://docs.stripe.com/elements/express-checkout-element), [Kartenformular](https://docs.stripe.com/payments/payment-element), [Belegen](https://docs.stripe.com/receipts) und [Connect-Webhooks](https://docs.stripe.com/connect/webhooks).

## Lokal prüfen

Mit Node, den installierten Projektabhängigkeiten und FFmpeg im Suchpfad lassen sich die Einzeltests aus dem Projektstamm starten.

```sh
node --import tsx --test services/cloud/src/workspace/*.test.ts
```

Der [Cloud-Test](cloud.test.mjs) benötigt eine isolierte lokale PostgreSQL-Testumgebung. Er nutzt synthetische Apple-Belege und Testkonten. Vor dem Verkauf bleiben echte Produktfreigaben, StoreKit-Sandbox, Rückerstattungen, Wiederherstellung nach Gerätewechsel und Abgleich mit den Apple-Abrechnungen gesondert zu prüfen.
