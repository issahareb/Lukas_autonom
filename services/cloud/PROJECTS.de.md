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
4. App schließen oder wechseln. Bereits angenommene Aufträge laufen auf dem
   Server weiter. Im Verlauf sind die letzten 30 Schritte aus den letzten
   24 Stunden abrufbar. Die Datenbank enthält für diese Zeit auch Ausgaben
   und gegebenenfalls Dateiinhalte. Keine Geheimnisse im Terminal eingeben.
   Ein expliziter Stopp kann bereits erfolgte Änderungen nicht zurücknehmen.
5. Die interaktive Bash unterstützt Zeileneingabe, Ctrl-C und Ctrl-D. Eine
   Terminalausführung dauert höchstens zehn Minuten, andere Projektoperationen
   höchstens vier Minuten. Die persönliche Freigabe läuft nach 30 Minuten ab.
   Kontingent, Modell- und Auftragsgrenzen gelten zusätzlich. Nach Ausfall des
   ausführenden Servers bleiben unklare Vorgänge zur Prüfung stehen. Es gibt
   keine automatische Wiederholung mit unbekannter Wirkung.

## Pakete und Netzwerk

Die Shell läuft als Linux-Nutzer ohne externen Netzwerkzugriff. Das Setup liest
package.json, direkte Versionen aus package-lock.json und requirements.txt und
meldet weitere Manifeste und fehlende Werkzeuge. npm und pip verwenden getrennte
Projektverzeichnisse und den Cache des Installationsnutzers. apt gilt für den
ganzen Rechner. Pakete mit Installationsskripten oder erforderlicher
Quellkompilierung können weitere Offline-Schritte benötigen. Die Erkennung
ersetzt keinen vollständigen Lockfile-Resolver für jedes Ökosystem.

In der App eine Paketliste prüfen oder einen einzelnen HTTPS-Download erlauben.
Für vom Agenten angeforderte Online-Aktionen wartet der Rechner höchstens zwei
Minuten auf eine einmalige Bestätigung im Projektverlauf. Der Download verwendet
den vorhandenen Filter für öffentliche Ziele. Der Agent kann weder
Netzwerkprofile setzen noch GitHub-Zugangsdaten aus dem Terminal abrufen.

## GitHub und Sicherungen

Der Nutzer gibt für private Importe und Veröffentlichungen einen auf das
Repository beschränkten Token pro Aktion ein. Zum Lesen wird Zugriff auf
Inhalte benötigt, zum Publizieren Schreibzugriff auf Inhalte und Pull Requests.
Der Cloud-Dienst verwendet ihn nur für diese Anfrage. Er wird weder auf der
Rechnerfestplatte noch in der Projekttabelle oder im Auftrag gespeichert.

Der Import holt den gewählten Commit als flachen Git-Checkout mit maximal
64 MiB Packdaten. Git LFS und Submodule werden nicht separat nachgeladen.
Vor einem Entwurfs-PR werden Ziel, Basis, Dateipfade, Löschungen und neue
Dateiinhalte angezeigt. Die App bestätigt den Hash des geprüften Stands.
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
Datenträger und seine Löschfristen. Für eine unabhängige Sicherung den
geprüften Stand zusätzlich extern versionieren.

## Vor einer Freigabe

In einer getrennten Testumgebung mit zwei Konten die Zustellung der
Terminaldaten, Abbruch, App-Wechsel, Ruhezustand und Wiederaufnahme,
Kontingentabrechnung sowie private GitHub-Berechtigungen prüfen. Die lokalen
Tests arbeiten mit einem temporären Git-Repository und simulierten Diensten.
