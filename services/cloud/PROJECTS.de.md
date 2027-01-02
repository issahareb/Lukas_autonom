# Projekte auf dem Cloud-Rechner

In der iPhone-App unter **Arbeitsplatz → Projekte, Terminal und GitHub** einen
Rechner mit aktivem Cloud-Zugang auswählen. Der Rechner und das Budget gehören
dem ausgewählten Konto. Die bisherigen Tarif-, Einladungs-, Einwilligungs- und
Notstoppregeln gelten weiterhin. Die Funktion erfordert die Module Computer und
IDE. Bestehende Konten brauchen keinen neuen Einladungscode.

## Vom Auftrag zum Ergebnis

1. Ein leeres Projekt erstellen oder einen GitHub-Branch in einen neuen Ordner
   importieren. Die Projektauswahl gilt für das Konto. Sie verschiebt keine
   Chats oder Erinnerungen. Projektordner teilen sich die Linux-Festplatte.
2. Beim persönlichen Server die Rechnersteuerung einschalten. **Autonom offline
   arbeiten** erlaubt mehrere lokale Schritte mit einer bestätigten Auswahl,
   Sitzung und Serververbindung. Der persönliche Server erhält ein kurzlebiges
   Ticket und eine auf den Chat-Auftrag beschränkte Berechtigung. Ein Wechsel
   entzieht vorherige Freigaben. Der Cloud-Chat verwendet dieselben Projektbefehle
   mit seiner eigenen Sitzung.
3. Lukas kann Dateien lesen, bearbeiten, Abhängigkeiten ermitteln, Shell-Skripte
   ausführen, Tests auswerten, nachbessern und Änderungen prüfen. Die Shell hat
   Zugriff auf die gesamte Kontofestplatte. Nur vertrauenswürdige Projekte und
   persönliche Server verbinden. Ergebnisse können an das Modell gelangen.
4. Für einen dauerhaften Auftrag unter **Autonome Aufträge** Ziel und
   Einschränkungen angeben und **In Arbeitskopie starten** wählen. Alternativ
   kann der Chat einen Vorschlag erstellen, der vor dem Start in der App
   bestätigt werden muss. Die Cloud nutzt für diese Aufträge ihr eigenes
   Modellrouting. Eine laufende Chatantwort bleibt beim ursprünglichen Server.
5. Die App kann geschlossen werden. Für die Weiterarbeit mit dem Server müssen
   die Cloud-Sitzung, die Auswahl, die Berechtigungen und das Budget gültig
   bleiben. **Auftrag stoppen** beendet künftige Schritte. Schon ausgeführte
   Änderungen bleiben erhalten. Hinweise gelten für die folgenden Schritte.

## Fortsetzen und abrechnen

Der Cloud-Dienst beansprucht wartende Aufträge über PostgreSQL. Er speichert
Ziel, Arbeitskopie, Fortschritt, letzte Ausführungs-ID und Ergebnisse. Für den
nächsten Modellschritt verwendet er den aktuellen Zwischenstand, die letzten
sechs Ergebnisse und bis zu drei frühere Projektzusammenfassungen. Zwei
Arbeitskopien können parallel laufen. Die Kopien übernehmen lokale Änderungen
an Git-Dateien und neue, nicht ignorierte Dateien. Die Ordner liegen auf
derselben Kontofestplatte. Paketinstallation und manueller Zugriff werden mit
anderen Rechneraktionen serialisiert.

Für Projektbefehle gibt es keine feste Gesamtdauer. Der Dienst reserviert vor
dem Start und danach alle 45 Sekunden ein neues Fenster von 120 Sekunden über
die Mischkalkulation aus #316. Darin ist Zeit für eine Unterbrechung der
Verbindung enthalten. Ohne Erneuerung beendet ein unabhängiger Wächter den
Prozess nach 100 Sekunden. Die Abrechnung verwendet kumulative Messwerte des
Rechners. Bei parallelen Aufträgen ist der ausgewiesene Anteil je Auftrag
daher eine Zuordnung zum messenden Schritt. Reservierungen, Leerlauf, getrennte
Betreiberbudgets und die Tarifgrenzen gelten weiterhin. Modellversuche samt
Ausweichanbietern laufen über dieselbe Reservierung und Abrechnung wie im Chat.
Die Anzeige im Auftrag umfasst erfasste Schritte. Für die Abrechnung gilt das
zentrale Buchungsjournal.

Vor einem ungedeckten Schritt pausiert der Auftrag. Bei wieder verfügbarem
Budget kann er fortfahren. Wird ein laufender Befehl unterbrochen, prüft Lukas
den Zwischenstand. Ein abgebrochener Prozess ist kein speicherbarer CPU-Zustand.
Bei einem Neustart versucht der Dienst, das bestehende Terminal anhand seiner
Sitzung wieder zu erreichen. Ungeklärte Ausführungen werden zur Prüfung
angehalten. Er sendet den ursprünglichen Befehl nicht automatisch erneut.
Ein normaler Chat besitzt keine dauerhafte Wiederaufnahme des gesamten Dialogs.

Die App zeigt die letzten 50 Rechneraktionen aus bis zu 30 Tagen sowie bis
zu 100 Aufträge. Auftragsdaten einschließlich gekürzter Ausgaben und
Zwischenstände bleiben am Konto. Keine Geheimnisse im Terminal eingeben.
Bei aktivierten Push-Mitteilungen signalisiert die App offene Entscheidungen
und abgeschlossene Aufträge.

## Pakete und Netzwerk

Die Shell läuft als Linux-Nutzer ohne externen Netzwerkzugriff. Das Setup liest
package.json, direkte Versionen aus package-lock.json und requirements.txt und
meldet weitere Manifeste und fehlende Werkzeuge. npm und pip verwenden getrennte
Projektverzeichnisse und den Cache des Installationsnutzers. apt gilt für den
ganzen Rechner. Pakete mit Installationsskripten oder erforderlicher
Quellkompilierung können weitere Offline-Schritte benötigen. Die Erkennung
ersetzt keinen vollständigen Lockfile-Resolver für jedes Ökosystem.

In der App eine Paketliste prüfen oder einen einzelnen HTTPS-Download erlauben.
Für Online-Aktionen wartet der Auftrag auf eine einzelne Bestätigung.
Während dieser Wartezeit braucht der dauerhafte Auftrag keinen laufenden
Prozess. Erlaubte Download-Domains können pro Projekt eingeschränkt werden.
Weiterleitungen werden abgelehnt. Der Download verwendet
den vorhandenen Filter für öffentliche Ziele. Der Agent kann weder
Netzwerkprofile setzen noch GitHub-Zugangsdaten aus dem Terminal abrufen.

In **Projektumgebung** kann ein Offline-Skript für neue Arbeitskopien
hinterlegt werden. Installierte Versionen unter `/opt/lukas/runtimes/node/<Version>/bin`
und `/opt/lukas/runtimes/python/<Version>/bin` lassen sich über `.nvmrc` und
`.python-version` auswählen. Ohne passende Installation gilt die Systemversion.
Die HTML-Vorschau startet einen kurzlebigen lokalen Webserver und benötigt
ein sandboxfähiges Chromium im Rechner-Image. Sie erzeugt eine PNG-Aufnahme
und einen DOM-Auszug je Abruf. Interaktive Tests können als lokale
Terminalskripte mit den installierten Werkzeugen laufen.

## GitHub und Sicherungen

Optional kann eine GitHub App mit aktiviertem Gerätefluss verbunden werden.
Dafür serverseitig `LUKAS_GITHUB_APP_CLIENT_ID` und den vorhandenen
`LUKAS_CLOUD_SECRET` konfigurieren. Den Gerätecode direkt bei GitHub
bestätigen und die Verbindung in der App abschließen. Zugang und
Erneuerungstoken werden kontogebunden verschlüsselt. Trennen löscht die
lokale Verbindung. Berechtigungen lassen sich auf GitHub widerrufen.
Die Anbindung erlaubt nur bestätigte Importe und Veröffentlichungen.

Alternativ gibt der Nutzer für private Importe und Veröffentlichungen einen auf das
Repository beschränkten Token pro Aktion ein. Zum Lesen wird Zugriff auf
Inhalte benötigt, zum Publizieren Schreibzugriff auf Inhalte und Pull Requests.
Der Cloud-Dienst verwendet ihn nur für diese Anfrage. Er wird weder auf der
Rechnerfestplatte noch in der Projekttabelle oder im Auftrag gespeichert.

Der Import holt den gewählten Commit als flachen Git-Checkout mit maximal
64 MiB Packdaten. Git LFS und Submodule werden nicht separat nachgeladen.
Vor einem Entwurfs-PR werden Ziel, Basis, Dateipfade, Löschungen und neue
Dateiinhalte angezeigt. Abgewählte Dateien werden bei der erneuten Prüfung ausgeschlossen. Die App bestätigt den Hash des geprüften Stands.
Eine geänderte Basis oder andere Inhalte verlangen eine neue Prüfung.
Nur neue Branches unter `lukas/` werden erstellt. Die Freigabe fasst die
Arbeitskopie in einem Commit zusammen. Bis zu 100 Textänderungen mit einer
Vorschau bis 240.000 Byte werden unterstützt. Workflow-Dateien sind gesperrt.
Es gibt keinen automatischen Merge oder Deploy. Fremde Automatisierungen des
Ziel-Repositorys können beim Veröffentlichen reagieren. Bei unklarer Rückmeldung
zuerst Branch und PR auf GitHub kontrollieren.

Vor Terminalstart, Dateiänderung und Download legt der Rechner eine lokale
Projektkopie an. Er bewahrt die letzten fünf Kopien pro Projekt auf. Eine
Wiederherstellung erzeugt einen neuen Ordner. Diese Kopien teilen sich den
Datenträger und seine Löschfristen. Für unabhängige Sicherungen kann der Nutzer bei
aktiviertem Cloud-Dateispeicher einen Stand als tar.gz speichern. Diese
Version belegt das reguläre Speicherkontingent. Enthalten sind reguläre
Dateien inklusive lokaler Konfiguration ohne `.git` und `node_modules`.
Grenzen pro Archiv sind 16 MiB komprimiert und 256 MiB Quelldaten.
Die Wiederherstellung erzeugt ein neues lokales Repository ohne GitHub-Bindung.

## Vor einer Freigabe

In einer getrennten Testumgebung mit zwei Konten die Zustellung der
Terminaldaten, Abbruch, App-Wechsel, Ruhezustand und Wiederaufnahme,
Kontingentabrechnung sowie private GitHub-Berechtigungen prüfen. Die lokalen
Tests arbeiten mit einem temporären Git-Repository und simulierten Diensten.
