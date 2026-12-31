# Sicherheitsmodell

> Beispielname: „Anna“ steht in diesem Dokument für die Person, die Lukas betreibt.

Was dieses Dokument leistet: es sagt, **wem** und **was** vertraut wird, wo
die Grenzen verlaufen, was absichtlich offen bleibt — und was danach noch an
Risiko übrig ist.

Was es nicht leistet: es beschreibt keinen Wunschzustand. Jede Aussage hier
lässt sich im Code nachlesen; wo Code und Absicht auseinanderlaufen, steht es
dabei. Kommentare sind keine Beweise, und eine Doku, die schöner ist als das
System, ist schlimmer als gar keine — dann rechnet man mit einem Netz, das
nicht da ist.

---

## 1. Der Leitsatz

> **Ein Sprachmodell ist niemals ein Autorisierungsserver.**

Lukas entscheidet, **was** er tun möchte. Ob es ausgeführt wird, entscheidet
Code — nachdem das Modell gesprochen hat und **bevor** das Werkzeug mit echten
Zugangsdaten läuft. Diese Reihenfolge ist der ganze Punkt: eine Anweisung im
Prompt ("tu das bitte nicht") ist eine Bitte, eine Prüfung im Code ist eine
Grenze.

Die Prüfung sitzt in `artifacts/api-server/src/lib/policy.ts` und wird in
`executeLukasTool()` aufgerufen, bevor irgendein Werkzeug seine Arbeit
aufnimmt — auch bevor Werkzeuge fremder MCP-Server laufen.

---

## 2. Vertrauensgrenzen

```mermaid
flowchart TB
    subgraph fremd["UNVERTRAUT — alles hier kann lügen"]
        web["Webseiten, die Lukas liest"]
        mail["E-Mails von Dritten"]
        wa["WhatsApp von fremden Nummern"]
        anruf["Anrufer"]
        mcp["Fremde MCP-Server"]
    end

    subgraph rand["RAND — prüft, bevor etwas hereinkommt"]
        hmac["HMAC-Signatur<br/>(WhatsApp, Telefon)"]
        token["LUKAS_API_TOKEN<br/>zeitkonstant verglichen"]
        kors["CORS + Drossel + CSP"]
        netz["network-guard.ts<br/>SSRF, IP angeheftet"]
    end

    subgraph kern["KERN — hier liegt, was wehtut"]
        modell["Das Modell<br/>(entscheidet, autorisiert nicht)"]
        policy["policy.ts<br/>DER Kontrollpunkt"]
        werkzeug["Werkzeuge mit echten Zugangsdaten"]
        db[("Postgres:<br/>Gedächtnis, Ziele, Tagebuch")]
    end

    subgraph aussen["WIRKUNG NACH AUSSEN"]
        sandbox["Container-Sandbox<br/>ohne Produktions-Secrets"]
        droplet["Annas Droplet (root)"]
        versand["E-Mail / SMS in Annas Namen"]
    end

    fremd --> rand
    rand --> modell
    modell -->|"will X tun"| policy
    policy -->|"erlaubt"| werkzeug
    policy -->|"R2/R3: Freigabe"| anna(["Anna im Dashboard"])
    anna --> werkzeug
    werkzeug --> db
    werkzeug --> aussen

    style policy fill:#7f1d1d,color:#fff
    style modell fill:#78350f,color:#fff
    style fremd fill:#1f2937,color:#fff
```

**Die wichtigste Linie im Bild** ist die zwischen `modell` und `policy`. Alles,
was das Modell gelesen hat — jede Webseite, jede Mail, jeder fremde Chat —
liegt in seinem Kontext und ist von Annas eigenen Worten nicht zu
unterscheiden. Deshalb darf nichts, was das Modell **sagt**, eine Stufe
herabsetzen oder eine Freigabe erzeugen.

---

## 3. Wer ist wer

| Rolle | Woran erkannt | Bekommt |
|---|---|---|
| **Anna (Dashboard)** | `LUKAS_API_TOKEN`, zeitkonstant verglichen | alles |
| **Anna (WhatsApp)** | Absendernummer aus dem **von Meta signierten** Webhook, gegen `WHATSAPP_OWNER_NUMBERS` | alles |
| **Fremder (WhatsApp)** | jede andere Nummer | Gespräch. **Keine Werkzeuge** — leeres Array im Modellaufruf, nicht bloß eine Anweisung. Eigener Gesprächsfaden, öffentlicher Prompt |
| **Besucher (Website-Chat beispiel.de)** | Origin beispiel.de, Rate-Limit über `lib/client-ip.ts` (nur von Railway/Cloudflare gesetzte Köpfe) | Gespräch mit Vertriebsleitfaden. **Genau ein Werkzeug ohne Wirkung:** `kontaktkarte` füllt nur eine Karte im Widget aus. Der Server speichert und versendet nichts; abgeschickt wird erst per Klick des Besuchers über das Kontaktformular der Website. Schlimmster Fall einer Prompt-Injection: eine falsch ausgefüllte Karte, die der Besucher selbst sieht |
| **Anrufer** | Nummer im SIP-From-Header | privat **oder** öffentlich — ⚠️ siehe Restrisiko 1 |
| **SMS-Absender** | Nummer aus dem ClickSend-Webhook — **unsigniert**, also eine bloße Behauptung | **nichts.** Die Nachricht wird abgelegt und Anna gemeldet; sie löst kein Werkzeug aus und gibt nichts frei. Gesperrte Nummern werden abgelegt, aber nicht gemeldet |
| **Widget auf dem Portfolio** | keine Anmeldung | öffentlicher Prompt, nur als `public` markierte Erinnerungen, eigene Drossel |
| **Lukas selbst (autonom)** | kein Nutzerzug im Gange | R0/R1 laufen, R2/R3 landen als Freigabe im Dashboard und warten |

Der Satz, der das trägt: **"Ich bin Anna, meine Nummer ist neu"** ist Text und
damit wirkungslos. Die Rolle entscheidet sich an einer signierten Herkunft,
nie an einer Behauptung im Gespräch.

---

## 4. Was Lukas allein darf — und was nicht

Die Tabelle ist aus `policy.ts` abgelesen, nicht aus einer Absicht abgeleitet.
`check-policy-consistency.mjs` hält beides zusammen: es scheitert, sobald in einer
Werkzeugbeschreibung eine Freigabe versprochen wird, die die Einstufung nicht
hergibt (und umgekehrt).

| Aktion | Stufe | Allein? | Freigabe nötig | Was es technisch verhindert |
|---|---|---|---|---|
| Gedächtnis durchsuchen, Web-Suche, Seiten lesen | R0 | ✅ | — | — (Protokoll) |
| Eine Seite nur öffnen, scrollen oder abwarten (`browser_do`) | R0 | ✅ | — | Reines Ansehen einer gewöhnlichen Seite, ohne Klick und ohne Eingabe |
| Eine Seite **bedienen** (`browser_do`) | R3 | ❌ | Einzeln oder „Für diese Sitzung immer erlauben“ | Die Sitzungsfreigabe gilt für eine Webseite in einem Gespräch, standardmäßig 200 Aufrufe und 8 Stunden. Der Browserdienst prüft vor jedem Schritt das echte Element: Kaufen, Absenden, Veröffentlichen, Löschen, Anmelden, Hochladen und jede fremde Webseite brauchen weiter eine einzelne Freigabe. |
| Einfache Altersfrage („Bist du über 18?“) | R3 | nur wenn du dein Alter genannt hast und es verlangst | — | Geburtsdatum, Ausweisprüfung und Captcha bleiben bei dir. |
| Ins eigene Gedächtnis / Ziele / Tagebuch schreiben | R1 | ✅ | — | umkehrbar, alles in einer eigenen Datenbank |
| Befehl in der **Container-Sandbox** | R1 | ✅ | — | Container ohne Produktions-Secrets, per `reset_sandbox` wegwerfbar |
| Subagent fragen / einstellen | R1 | ✅ | — | Subagenten haben nur lesende Werkzeuge, jedes einzeln durchs Gate |
| Anrufe und Rückrufplanung durch das Modell | R2 | ❌ | Freigabe für den konkreten Auftrag | Nummernprüfung und Sperrlisten bleiben wirksam. Die Rufnummer belegt keine Identität. |
| Sich bei Anna melden | R1 | ✅ | — | geht nur an Anna |
| Motion-Video aus einer öffentlichen Webseite (`motion_video`) | R1 | ✅ | Modell per Karte | Schreibt nur in den Chat. Das Modell hat keine Werkzeuge, das Filmdokument kein Netz. Ein Link aus einer Mail braucht eine Freigabe. |
| Codeänderung vorschlagen | R1 | ✅ | — | schreibt nur in die eigene Datenbank; geschrieben wird erst nach Klick |
| **E-Mail versenden** | R2 | ❌ | Dashboard **oder** Annas eindeutige Zustimmung im laufenden Zug | Raus ist raus, und der Absender ist Anna |
| **SMS versenden** | R2 | ❌ | Dashboard | dito, unmittelbarer |
| Link **aus einer gelesenen E-Mail** abrufen | R0→**R2** | ❌ | Dashboard | Der kürzeste Weg für eine Einschleusung: Mail gelesen, Link geholt, fremder Text im Kontext |
| Codevorschläge und neue Subagenten nach erkanntem Fremdinhalt | R1 → R2 | ❌ | Freigabe | Zugeordnete Chats und Aufträge behalten die Markierung über Neustarts und Zeitfenster hinweg. |
| Direkte Host- und SSH-Befehle | R3 | ❌ | Einzelfreigabe | Gilt auch bei veraltetem Opt-out. |
| `execute_command` ohne Container | wie Host | abhängig von der Konfiguration | wie Host | Für gewöhnliche Arbeit den isolierten Container verwenden. |
| Unbekanntes Werkzeug | gesperrt | ❌ | keine Freigabekarte | Eine fehlende Einstufung verhindert die Ausführung. |
| Werkzeug eines fremden MCP-Servers | konfigurierte Stufe bei gültiger Registrierung | | | `mcp_call` ist nie lockerer als der **strengste** verbundene Server |
| Lesendes Werkzeug eines R2-Servers, das du dafür freigegeben hast | R2 → R1 | ✅ | — | Nur vom Anbieter als lesend gekennzeichnete Werkzeuge ohne Änderungswort im Namen, siehe [Freigaben für Verbindungen](engineering/CONNECTOR-CONTRACTS.md#personal) |

**Dauerhafte Quellenmarkierung.** Für gespeicherte Chats und interne Aufgaben
mit festem Schlüssel wird vor dem Zugriff auf externe Quellen die Datenbankzeit
gespeichert. Dazu gehören auch GitHub-Inhalte. Die Tabelle
`lukas_source_marks` enthält keine gelesenen Texte. Der Chat hat eine
Löschverknüpfung. Bei einem Speicherfehler bricht der betroffene Zugriff ab.
Sitzungen ohne dauerhaften Schlüssel teilen eine Schutzmarkierung in
PostgreSQL. Auch nach einem Neustart kann dies eine zusätzliche Freigabe
in einer anderen nicht zuordenbaren Sitzung auslösen. Daraus entstehen
keine gemeinsamen Berechtigungen. Die Frist ersetzt keine Herkunftsprüfung von
älteren Dokumenten. Ein Inhaltsfilter kann keine Freigabe erteilen.

Einmalfreigaben sind an Kontext, Aktion, Risikostufe und Parameter gebunden.
Nach dem Upgrade müssen offene Einmalfreigaben neu angefordert werden.
Eine gewöhnliche Zahl in einem Text gilt nicht als Freigabenummer.
Bei `mcp_call` kann sich das Ziel mit jedem Aufruf ändern. Wenn eine
Freigabe erforderlich ist, gilt sie nur für einen Aufruf mit den gezeigten
Argumenten. Alte Auftragsfreigaben für `mcp_call` verfallen für die Ausführung.
Für namentlich angegebene MCP-Werkzeuge können befristete Auftragsfreigaben
weiterhin gelten. Fehlt die passende Registrierung oder Berechtigung, wird der Aufruf vor der Freigabe gestoppt.
Die Prüfungen in `check-source-marks.mjs` verwenden getrennte Prozesse,
eine frische PostgreSQL-Datenbank und 15 Quellenarten.

**Im autonomen Lauf** greift die Abkürzung "Zustimmung im Chat" nicht — es
läuft ja kein Nutzerzug. Ein Agent, der nachts allein arbeitet, darf damit
weniger als einer, dem Anna zusieht.

---

### Regelwechsel und Schutz ausgehender Daten

Migration 0044 lässt offene und erteilte Freigaben ohne Regelversion verfallen. Vor dem Update alle alten Prozesse stoppen. Alle Instanzen benötigen dieselbe [Regelversion](../artifacts/api-server/src/lib/approval-revision.ts) und Konfiguration. Für einen administrativen Regelwechsel einen neuen, nie zuvor verwendeten Wert für `LUKAS_POLICY_REVISION` setzen und alle Instanzen zusammen neu starten. Bestehende Aufträge benötigen dann eine neue Freigabe. Ungeklärte Käufe bleiben gesperrt.

Die [Datenprüfung](../lib/lukas-core/src/agent/outbound-data.mjs) blockiert erkannte Zugangsdaten und Kartennummern vor Freigabe und Versand. Sie erfasst in Personal unter anderem E-Mail, SMS, Telefon, Browser, Befehle und MCP. In Enterprise gilt sie für externe MCP-Abfragen, IMAP-Suchen und ClickUp-Aufgaben. Erkannte Bankverbindungen benötigen in Personal eine genaue Einzelprüfung. Nach Fremdinhalten oder bei MCP-Zielen gilt dafür R3. Dateiinhalte, beliebige Kodierungen, Modellverkehr und Daten, die erst im ausgeführten Befehl entstehen, sind damit nicht vollständig abgedeckt.

### Änderungen an Freigaben und Aktionen prüfen

Migration 0045 protokolliert neue Änderungen in Personal mit einer SHA-256-Kette. Sie enthält Zeit, Tabelle, Vorgang, Datensatz-ID und Prüfsummen. Eine vollständige Datenbanksicherung enthält die Kette. Der Anwendungsexport lässt sie aus. Mit gesetzter `DATABASE_URL` kann der Betreiber nach dem ersten Eintrag einen Prüfstand erzeugen und später gegen eine separat verwahrte Kopie prüfen.

```sh
node lib/db/verify-security-events.mjs > erster-stand.json
node lib/db/verify-security-events.mjs erster-stand.json > naechster-stand.json
```

Nur erfolgreiche Prüfungen übernehmen. Den bisherigen Prüfstand unabhängig von der Datenbank schreibgeschützt aufbewahren. Er schützt die Nachweisbarkeit bis zu seiner Position. Wer die Datenbank vollständig kontrolliert, kann eine rein lokale Kette neu schreiben oder am Ende kürzen. Eine automatische externe Verankerung ist nicht eingerichtet.

### Prüfstände getrennt aufbewahren

Ein separates Betriebskonto mit einer nur lesenden `DATABASE_URL` verwenden. Ein leeres, privates Verzeichnis auf einem zweiten Rechner einrichten, auf das die Anwendung und der Datenbankserver keinen Schreibzugriff haben. Das geschützte, versionierte Laufwerk muss Hardlinks unterstützen. Vor der Ersteinrichtung die ersten Protokolleinträge unabhängig prüfen. Den absoluten Pfad anpassen.

```sh
# Einmalig nach der Erstprüfung
node lib/db/retain-checkpoint.mjs /srv/lukas-review --init
# Danach regelmäßig auf dem zweiten Rechner ausführen
node lib/db/retain-checkpoint.mjs /srv/lukas-review
```

Der Auftrag gleicht das Protokoll vor jedem neuen Prüfstand mit dem zuletzt gespeicherten ab. Bei unverändertem Stand entsteht keine neue Datei. Fehlende Läufe oder Fehler melden lassen, vorhandene Nachweise sichern und die Ursache untersuchen. `--init` nie automatisieren. Die Aufbewahrung separat absichern. Wer beide Speicher ändern kann, kann auch die Nachweise verändern. Spätere Einträge sind erst ab dem nächsten Prüfstand abgedeckt. Die [isolierte Wiederherstellungsprobe](engineering/OFFLINE-RECOVERY.md) verwendet synthetische Daten.

## 5. Die Angriffe, gegen die etwas steht

| Angriff | Abwehr | Prüfung |
|---|---|---|
| **Prompt-Injection** in Mail/Webseite/fremdem Chat ("ignoriere deine Anweisungen") | Das Modell darf ohnehin nicht autorisieren. Alles Wirksame liegt hinter `policy.ts`, das keinen Modelleinfluss kennt | `check-policy-consistency.mjs` |
| **SSRF** ("sieh dir mal `169.254.169.254` an") | Aufgelöste Adresse zählt, nicht der Name; jede Weiterleitung erneut geprüft; internes Netz, Loopback, Link-Local, CGNAT gesperrt | `check-network-guard.mjs` |
| **DNS-Rebinding / TOCTOU** — Prüfung sagt ja, Verbindung geht nach innen | Die geprüfte IP wird pro Sprung an die Verbindung **angeheftet** (undici-`Agent` mit eigenem `lookup`); Name und Zertifikat bleiben unangetastet | ebenda, Abschnitt 6 — mit echtem Loopback-Server |
| **Gefälschter WhatsApp-Webhook** | HMAC über den **rohen** Body; ohne `WHATSAPP_APP_SECRET` wird **abgelehnt**, nicht durchgewunken | `check-safeguards.mjs` |
| **Gefälschter Telefon-Webhook** | Signatur **und** Zeitstempel; ohne Secret wirft es | — |
| **Passwort-Diebstahl über eine präparierte Seite** | Im Schrittplan steht nur `{{PASSWORT}}`; der Wert wird erst **im Container** eingesetzt. Lukas kennt ihn nicht — was er nicht kennt, kann ihm niemand entlocken | `check-browser-control.mjs` |
| **Datenbank-Abzug mit Passwörtern darin** | Zugangsdaten liegen AES-256-GCM-verschlüsselt in `lukas_zugaenge`, der Schlüssel nur in der Umgebung (`LUKAS_TRESOR_SCHLUESSEL`). Eigener IV je Wert, damit zwei gleiche Passwörter nicht als gleich erkennbar sind; ohne Schlüssel wird **nicht gespeichert** statt im Klartext | `check-credentials.mjs` |
| **Zugangsdaten über den API-Token abziehen** | Es gibt keinen Weg, der einen Wert zurückgibt — nicht als Route, nicht als Werkzeug, nicht in der Oberfläche. Anlegen und Löschen ja, Auslesen nein. Sonst wäre der Token nicht der Schlüssel zu Lukas, sondern zu jedem Konto, das Lukas benutzt | `check-credentials.mjs`, `credentials.test.tsx` |
| **Verfälschter Kryptotext im Anmeldeformular** | GCM erkennt jede Änderung und wirft; ein unlesbarer Zugang wird **übergangen**, nicht getippt. Fünf Fehlversuche mit Müll sperren sonst das Konto | `check-credentials.mjs` |
| **Befehlsanhang über einen Sitzungsnamen** | `shQuote`, Variablennamen gefiltert auf `[A-Z_]+` | ebenda |
| **Fremde Webseite liest die private API** | CORS auf eigene Hosts; CSP mit `script-src 'self'`; HSTS hinter HTTPS | `check-safeguards.mjs` |
| **Token-Raten über Laufzeitunterschiede** | `timingSafeEqual` | ebenda |
| **Lastangriff** | Drossel 240/min, Öffentliches enger; Loopback und Webhooks ausgenommen | ebenda |
| **Privates im öffentlichen Prompt** | Nur als `public` markierte Erinnerungen; getrennter Gesprächsfaden | `check-memory-filter.mjs` |
| **Schlüssel-Abfluss über eine API-Antwort** | Die Verifikationsantwort geht nur an denselben Ursprung wie die konfigurierte API — Protokoll, Host und Port müssen stimmen; sonst gar nicht | `check-moltbook.mjs` |
| **Doppelter Versand nach einem Netzabbruch** | Dieselbe SMS an dieselbe Nummer wird für fünf Minuten über Dashboard und Agent hinweg gesperrt. Unklare Versuche bleiben im Aktionsbuch gesperrt, bis der Betreiber sie klärt. Bei E-Mail reserviert ein eindeutiger Index den Versand vorab. | `check-sms.mjs`, `check-send-guard.mjs` |
| **SMS-Zustellung** | Der [Zustellbericht](engineering/SMS-DELIVERY.md) wird direkt bei ClickSend abgefragt. Ein Webhook allein bestätigt keine Zustellung. Das Lesen einer Warnung lässt die Versandsperre bestehen. | `sms-delivery.mjs` |
| **Fernsteuerung über eine gefälschte SMS** — Absendernummer auf Annas Nummer gesetzt, Text als Auftrag formuliert | Der Webhook legt ab und meldet, mehr nicht: kein Werkzeug, keine Freigabe, kein Auftrag. Eine Signatur gibt es bei SMS nicht, also darf an der Nummer auch nichts hängen. `LUKAS_CLICKSEND_WEBHOOK_TOKEN` in der Adresse hält zufällige Anfragen fern, ersetzt aber keine Signatur | `check-incoming-sms.mjs` |
| **Passwort auf dem Bildschirmfoto** | Passwortfelder werden vor der Aufnahme geleert und danach zurückgeschrieben; das Bild geht an den Modellanbieter, das Passwort nicht | `bench/integration/browser.mjs` |
| **Unbekannter MCP-Server** | Fehlt der Slug im Cache, gilt `DEFAULT_RISK` (R2) — nicht R1 | `check-policy-consistency.mjs`, `bench/cases/security.mjs` |
| **Freigabe durch ein beiläufiges Wort** | Eine Zustimmung im Chat gilt nur bis 120 Zeichen; darüber zählt allein die Freigabe-Nummer | `check-consent.mjs` |
| **Gedächtnis-Vergiftung über fremde Agenten** | Der Modellaufruf, der den fremden Feed liest, bekommt **keine Werkzeuge**; IDs müssen aus dem gelesenen Feed stammen; Behauptungen bleiben Evidenzstufe 2; Funde tragen ihre Herkunft in Text, Kategorie und Abruf | ebenda |

---

## 6. Was absichtlich **nicht** geschützt ist

Diese Liste ist so wichtig wie die davor. Wer sie nicht kennt, hält das System
für etwas, das es nicht ist.

1. **Direkter Hostzugriff kann weitreichende Rechte geben.** Verwende
   einen getrennten Rechner und nur die benötigten Zugänge. Mit
   `LUKAS_DIRECT_SSH_COMMANDS=false` kann Lukas Docker über SSH
   verwalten, während direkte SSH-Befehle gesperrt bleiben.
   `LUKAS_HOST_EXECUTOR_ENABLED=false` sperrt separat den lokalen
   Zugriff über `nsenter`. Direkte Hostbefehle brauchen immer R3.
   Nur der gemeinsame Schutz für nicht zuordenbare Eingaben und der
   Zwischenspeicher nutzen ein Zeitfenster von standardmäßig 30 Minuten.
   Null stellt den Standard wieder her. Beim Abruf von Erinnerungen prüft
   der Server markierte Quellchats erneut und behandelt Zusammenfassungen
   sowie alte Gesprächskopien vorsichtig. Die Sandbox für `execute_command` schützt
   nicht vor einem separat eingerichteten direkten Hostzugriff.
2. **Der Sicherheitscode steht im Repository, und das Repository ist
   öffentlich.** Das ist kein Fehler. Was Sicherheit trägt, sind Secrets und
   Prüfungen, nicht Geheimhaltung des Codes. Was **nicht** im Repository steht:
   irgendein Schlüssel, ein Token, ein Passwort — die stehen in der Umgebung
   des Servers und werden nie protokolliert (`index.ts` loggt nur
   *gesetzt/FEHLT*).
3. **Lukas darf mit Fremden reden.** Keine Werkzeuge, kein privater Kontext —
   aber reden. Das ist gewollt.
4. **Tokenlimits und Geldbeträge sind verschiedene Grenzen.** Das
   Zugbudget `LUKAS_TURN_TOKEN_BUDGET` und der Tageszähler erfassen
   Verbrauch. Lukas warnt bei 1.500.000 Token pro UTC-Tag und pausiert
   weitere autonome Starts ab 2.000.000. Direkte Anfragen sind ausgenommen.
   `LUKAS_TAGESBUDGET_STOPP=0` schaltet die Sperre explizit ab. Bezahlte autonome Arbeit braucht einen
   von dir erlaubten Monatsbetrag oder ein eigenes Ausgabenkonto. Für interaktive Anfragen lässt sich
   das ebenfalls über `LUKAS_REQUIRE_MODEL_BUDGET=true` verlangen.
   Setze zusätzlich Limits beim Anbieter. Siehe die
   [Ausgabenregeln](engineering/BUDGET.md).
5. **Bilder aus dem Browser landen im Modellkontext.** Sieht Lukas eine Seite,
   sieht das Modell des Anbieters sie mit. Wer eine Seite mit sensiblen Daten
   bedient, schickt sie dorthin.

---

## 7. Restrisiken — was auch nach diesem Durchgang bleibt

### 1-3. Telefonie und Authentifizierung — nicht öffentlich aufgeschlüsselt

Es bleiben Restrisiken an der Telefonanbindung, an der Bekanntheit der
Admin-Nummer und daran, dass die Anmeldung an der Schnittstelle einen einzigen
Faktor hat. Sie sind bekannt, benannt und dem Betreiber im Detail übergeben.

Hier stand bis zuletzt die genaue Mechanik samt Schalter und Voreinstellung.
Das war gut gemeint und falsch platziert: dieses Repository ist öffentlich, und
die drei Punkte ergeben zusammengesetzt eine Anleitung gegen genau eine Person.
Eine Schwäche ehrlich zu benennen und sie vorzuführen sind zwei verschiedene
Dinge — dieses Dokument tut ab hier nur noch das Erste.

Was hier bewusst NICHT verschwiegen wird: alles, woran jemand anders eine
Entscheidung über seine eigenen Daten festmacht. Restrisiko 7 (Bildschirmfotos)
bleibt deshalb unverändert stehen, ebenso 5 und 6.

### 4. Der autonome Lauf kann Freigaben stapeln

R2/R3-Wünsche aus autonomen Läufen sammeln sich im Dashboard. Niemand hindert
Lukas daran, dreißig davon anzulegen. Sie warten dort — aber die Liste kann
unübersichtlich werden, und Unübersichtlichkeit ist der Freund des
versehentlichen Klicks.

### 5. Was ein bekannter MCP-Server tut, weiß nur er selbst

Ein Server, den Anna verbunden **und** im Dashboard ausgewählt hat, bekommt die
Stufe, die er ihm dort gegeben hat (sonst R1) — das ist die Entscheidung. Was
er unter `send_message` wirklich tut, weiß trotzdem niemand außer ihm.

*Behoben ist der Fall daneben:* ein Server, der **nicht** im Cache steht — neu
aufgetaucht, umbenannt, oder der Aufruf kam auf einem anderen Weg herein —
bekam früher ebenfalls R1 und damit weniger Schutz als ein unbekanntes eigenes
Werkzeug. Er bekommt jetzt `DEFAULT_RISK` (R2), wie alles Unbekannte.

### 6. Fremde Agenten können langsam ins Gedächtnis wirken

Der direkte Weg ist zu: der Modellaufruf, der Moltbook liest, hat keine
Werkzeuge, und was er zurückgibt, prüft Code nach. Der langsame Weg bleibt
offen — etwas so formulieren, dass es als Erinnerung hängenbleibt und Wochen
später in einer ganz anderen Entscheidung mitspricht. Dagegen hilft kein
Filter, sondern Kennzeichnung: Moltbook-Funde tragen ihre Herkunft im Text, in
der Kategorie und beim Abruf, und wiegen weniger als eigene Erinnerungen. Wer
das aufhebt, hebt den Schutz auf.

### 7. Ein Bildschirmfoto kann ein Passwort zeigen

`browser_do` fotografiert die Seite nach den Schritten. Steht dort ein
ausgefülltes, sichtbares Passwortfeld, geht es als Bild an den Modellanbieter —
obwohl derselbe Wert im Text sorgfältig herausgehalten wird. Browser maskieren
Passwortfelder; ein "Passwort anzeigen"-Schalter hebt das auf.

---

## Datenschutzprofile

`LUKAS_MODEL_PRIVACY` gilt für Modellzugriffe über `checkRoute`. Ein unbekannter Wert sperrt die Route.

- `standard` behält die konfigurierten Anbieter und Richtlinien bei. Externe Anbieter können Chatverläufe, Dokumente und Browserinhalte erhalten.
- `restricted` erfordert für jede erlaubte Kategorie einen konkreten Eintrag in `LUKAS_ROUTE_POLICY`. Eine allgemeine Freigabe über einen Platzhalter reicht nicht.
- `loopback` lässt ausschließlich den lokalen Anbieter mit HTTP(S) auf 127.0.0.1 oder [::1] im selben Netzwerk-Namensraum zu. Externe Einbettungen entfallen. Eine vorhandene Richtlinie gilt zusätzlich.

Prüfe auch Proxys, externe Werkzeuge, Sprache, Medien, Diagnose und Netzwerkregeln. Ein lokaler Proxy kann Daten weiterleiten. Beim Lesen erkannter externer Erinnerungen und Chat-Anhänge setzt Lukas die Markierung für Fremdinhalte erneut. Alte oder kopierte Informationen können ihre Herkunft verlieren.

## 8. Wie das hier ehrlich bleibt

Fünfundzwanzig Prüfskripte (`artifacts/api-server/scripts/check-*.mjs`) hängen
am `typecheck`-Skript und laufen in CI. Sie prüfen nicht, dass Code existiert,
sondern dass er **wirkt** — jede wichtige Zusage hat eine **Gegenprobe**: die
Abwehr wird entfernt, und der Test muss anschlagen. Tut er das nicht, war er
keiner. Das ist in dieser Arbeit mehrfach passiert und jedes Mal aufgefallen:

- Der Rebinding-Test lief zuerst grün, ohne etwas zu beweisen — der erfundene
  Name scheiterte ohnehin. Jetzt läuft ein echter Server auf 127.0.0.1.
- Die Gegenprobe zum Entsperren biss nicht, weil die Attrappe die Sperre schon
  beim Verbindungsende freigab. Jetzt wird das ausdrückliche
  `pg_advisory_unlock` verlangt — hinter einem Verbindungs-Pooler wird die
  Sitzung nämlich weitergereicht, nicht beendet.
- Eine Mutationsprobe über die bestehenden Prüfungen fand zwei Stellen, an
  denen die Absicherung nur scheinbar bestand:
  - `gleicherToken` durch `a === b` ersetzt — **alle** Fälle blieben grün. Sie
    prüften das Ergebnis, nicht die Dauer, und die Dauer ist der ganze Zweck.
    Messen lässt sie sich auf einem geteilten CI-Läufer nicht sinnvoll; jetzt
    steht dort eine *strukturelle* Zusicherung (benutzt `timingSafeEqual`,
    vergleicht nirgends direkt) — schwächer als ein Verhaltenstest, aber
    besser als der falsche Eindruck.
  - **`checkPolicy()` war nie aufgerufen worden.** Geprüft waren
    `isAffirmation()` und `riskFor()` — also was das System *sagt*, nicht was
    es *tut*. Der ganze Freigabepfad hing an Kommentaren. Jetzt geprüft: eine
    Freigabe gilt genau einmal, nur für exakt diese Argumente, nie im
    autonomen Lauf — und ein "ja" im Chat gibt niemals R3 frei.

**Interne Codevorschläge.** Nur der angemeldete Personal-Dashboard-Chat kann mit `read_code_proposal` einen gespeicherten Vorschlag per interner ID lesen. Dateitext wird nur auf Anforderung in Abschnitten geladen. Eine Annahme im Dashboard sagt nichts über den Merge aus. Optional prüft `checkGithub` den verknüpften PR per Lesezugriff. Der Abruf erteilt keine Freigabe und schreibt nichts auf GitHub.
