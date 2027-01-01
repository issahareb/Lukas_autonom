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

### Eigener Web-Marktplatz

Die Cloud liefert unter /skills auf derselben HTTPS-Domain einen Marktplatz mit E-Mail-Code-Anmeldung, Suche, Angebotsdetails und Bestellübersicht vor der Zahlung. Für die geräteübergreifende Nutzung dieselbe bei LUKAS hinterlegte Identität verwenden. Die Websitzung hält das Token ausschließlich im Arbeitsspeicher. Nach der Rückkehr kann man sich erneut anmelden. Im iPhone-Kaufdialog bleibt ausschließlich StoreKit. Es gibt dort keine externen Zahlungslinks.

[pricing.ts](src/workspace/pricing.ts) berechnet für den Webverkauf den kleinsten Centpreis ab 1 €, bei dem nach geschätzter Zahlungsgebühr und Provision mindestens der Wunschbetrag bleibt. Der Webtarif wird bei Bestellerstellung fixiert. Ab dem Stichtag wird der Preis für neue Aufträge automatisch neu ermittelt. Die 3 % beziehen sich hier auf den Web-Endpreis. Das Zahlungsentgelt trägt der Ersteller. Je Zahlart, Bank und Steuerstatus kann der tatsächlich verfügbare Betrag abweichen. Beispiel mit frei gewählten Testkosten von 1,5 % plus 25 Cent und 100 € Wunschbetrag ergibt 101,78 € zum Start und 104,97 € danach. Diese Testkosten sind kein Anbieterangebot.

[checkout.ts](src/workspace/checkout.ts) verknüpft die Bestellung mit Käufer, festem Anbieterprofil, Fassung, Tarif und Betrag. Die Plattform behält die Verwaltung von Preisen, Kaufrechten und Erstattungen. [payments.ts](src/workspace/payments.ts) nutzt als ersten Adapter Mollie Connect mit direkt angebundenen Verkäuferkonten. Der Dienst übernimmt Zahlungsdaten, Wallet-Oberfläche und Auszahlung auf das Verkäuferkonto. Im gehosteten Checkout erscheinen die originalen Wallet-Buttons bei unterstütztem Gerät, Browser und freigeschaltetem Profil. Karten, PayPal und weitere Zahlungsmethoden hängen von der jeweiligen Freischaltung ab. Die Plattform erhebt während der Aktion keine Application Fee. Später wird der berechnete Centbetrag an den Abwickler übermittelt. Auf der Zielseite oder durch Clientdaten wird kein Kauf bestätigt.

Vor einer späteren Aktivierung separat konfigurieren. Der Entwurf selbst hinterlegt weder Geheimnisse noch einen Starttermin.

| Variable | Verwendung |
|---|---|
| LUKAS_SKILL_LAUNCH_UTC | Gemeinsamer erster Verkaufstag, YYYY-MM-DD um 00:00 UTC. Erster Zugriff speichert das Datum je Datenbank. Das Monatsende wird auf den letzten gültigen Tag begrenzt. Eine geänderte Konfiguration darf das Fenster nicht zurücksetzen. |
| LUKAS_SKILL_APPLE_BPS | Optional 1500 statt der kalkulatorischen 3000 Basispunkte. |
| LUKAS_SKILL_WEB | Standard aus. Für neue Webbestellungen explizit Sandbox oder Production, passend zu LUKAS_SKILL_STORE. |
| LUKAS_SKILL_WEB_ORIGIN | Exakter öffentlicher HTTPS-Origin der Cloud ohne Pfad oder abschließenden Schrägstrich. |
| LUKAS_SKILL_MOLLIE_ID und LUKAS_SKILL_MOLLIE_SECRET | Zugang der Connect-Anwendung im Secret Store. Getrennte Zugänge je Umgebung einsetzen. |
| LUKAS_SKILL_MOLLIE_SELLERS | Geschütztes JSON-Objekt, dessen Schlüssel die Account-UUID des Erstellers ist. Pro UUID eine Liste freigegebener bzw. archivierter Profile. |

Struktur eines rein fiktiven Profils für die manuelle Pilotanbindung

```json
{
  "00000000-0000-4000-8000-000000000001": [
    {
      "profile": "pfl_example",
      "name": "Beispielanbieter",
      "approved": false,
      "refreshToken": "<secret-store>",
      "costs": {"bps":150,"fixed":25}
    }
  ]
}
```

Der Betreiber muss die Verkäufer nach Identitäts-, Steuer- und Vertragsfreigabe dem richtigen Connect-Profil zuordnen. Das OAuth-Onboarding und die sichere Hinterlegung der Refresh-Tokens erfolgen im Pilot außerhalb der App. Benötigt werden onboarding.read, payments.read und payments.write. Alte Profile für spätere Erstattungen erhalten und auf approved=false setzen. Pro Konto genau ein aktives Profil vorsehen. Der Server fragt vor einer neuen Zahlung die Empfangs- und Auszahlungsfreigabe des Dienstleisters ab. Produktionsfreigabe erst nach Klärung von Vertragsrolle, Umsatzsteuer, Kundendokumenten, Widerruf, Anbieterbedingungen und Wallet-Verfügbarkeit.

### Abgleich und Fehlerfälle

- POST /skills/events/:id ist ein Wecksignal. Der Server prüft die gespeicherte Zahlungs-ID und ruft anschließend den Status direkt beim Anbieter ab. Profil, Bestell-ID, Betrag, EUR und Umgebung müssen übereinstimmen. Bei abgeschaltetem Webverkauf die alte Store-Umgebung und Zugangsdaten für Rückmeldungen erhalten.
- Eine eindeutige offene Bestellung verhindert doppelte Aufträge. Bei unbekanntem Ergebnis von creating oder review niemals blind eine zweite Zahlung eröffnen. Die Bestellung über die UUID in den Zahlungsmetadaten beim Anbieter klären, eine gefundene Zahlung erst nach Zuordnungsprüfung verknüpfen und abgleichen. Nur nach dokumentiertem Nichtzustandekommen den Auftrag als fehlgeschlagen schließen.
- Die Webansicht aktualisiert eigene offene Bestellungen zusätzlich zur Anbieterbenachrichtigung. Ein kompletter Refund oder Chargeback widerruft nur das betroffene Kaufrecht. Teilrückgaben reduzieren die erfassten Beträge. Die Differenzen im Webjournal sind Sollwerte für die Provisionsabrechnung. Bei fehlender automatischer Gebührenrückgabe beim Anbieter muss der Betreiber die Differenz separat gutschreiben. Kein automatischer Geldversand aus dem Journal.
- Keine Vermischung von Webzahlungen mit Apple-Auszahlungen, Abo-Budgets oder Gratis-Skills. Die eigentliche Zahlungsgebühr kann vom Schätzwert abweichen. Bei der Abrechnung zählt der Anbieterbeleg.

Anbieterdokumentation für [Application Fees](https://docs.mollie.com/docs/application-fees), [Apple Pay](https://docs.mollie.com/docs/apple-pay), [Google Pay](https://docs.mollie.com/docs/google-pay) und [Zahlungsstatus](https://docs.mollie.com/reference/get-payment).

## Lokal prüfen

Mit Node, den installierten Projektabhängigkeiten und FFmpeg im Suchpfad lassen sich die Einzeltests aus dem Projektstamm starten.

```sh
node --import tsx --test services/cloud/src/workspace/*.test.ts
```

Der [Cloud-Test](cloud.test.mjs) benötigt eine isolierte lokale PostgreSQL-Testumgebung. Er nutzt synthetische Apple-Belege und Testkonten. Vor dem Verkauf bleiben echte Produktfreigaben, StoreKit-Sandbox, Rückerstattungen, Wiederherstellung nach Gerätewechsel und Abgleich mit den Apple-Abrechnungen gesondert zu prüfen.
