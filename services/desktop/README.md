# L.U.K.A.S. Desktop für Windows · Prototyp

Ein lokaler Versuch mit genau einer Aktion. Eine Person prüft einen Textvorschlag und wählt mit einem Tastenkürzel ein leeres Notepad-Feld. Der Adapter prüft das Ziel erneut, fügt eine Zeile ein und vergleicht den ausgelesenen Inhalt. Er verwendet die Windows-API direkt. Weder Skydive noch ein bestimmtes KI-Modell sind erforderlich.

## Erster Test ohne Netz oder Modell

Voraussetzungen sind ein interaktiver Windows-Desktop, der Windows-Editor (Notepad) und Python 3.11 oder neuer in der 64-Bit-Version. Normale Benutzerrechte genügen.

1. Im Editor einen neuen leeren Tab öffnen. Keine echte Datei verwenden.
2. In diesem Ordner **Demo.cmd** doppelklicken oder in PowerShell `py -3 -B desktop.py` ausführen.
3. Den Vorschlag im Windows-Dialog lesen und mit **Ja** bestätigen. Dann in die leere Textfläche klicken und innerhalb von insgesamt 45 Sekunden **Strg+Alt+F8** drücken. Auf einem Cloud-PC müssen beide Tasten und F8 in der Windows-Sitzung ankommen.
4. Erwartet wird genau einmal „Hallo! L.U.K.A.S. Desktop ist bereit.“ und in der Konsole „Text eingefügt und geprüft.“ Danach den Testtab ohne Speichern schließen.

Mit **Nein** im Dialog oder **Strg+Alt+F9** während der Zielwahl ablehnen. Nach 45 Sekunden verliert der Vorschlag seine Gültigkeit, auch wenn der Dialog noch sichtbar ist. Ein bereits zugestellter Schreibvorgang lässt sich so nicht zurücknehmen. Während des Einfügens nicht parallel tippen. Bei unklarem Ergebnis den Tab selbst prüfen.

Den Test mit einem bereits gefüllten Testtab, mit einem anderen Programm im Vordergrund sowie mit Ablehnung wiederholen. In allen drei Fällen muss der Inhalt unverändert bleiben. Wenn die Tastenkombination belegt ist oder eine Editor-Version das Textfeld anders darstellt, bricht der Versuch ab. Es gibt keinen Rückfall auf ungezielte Tastatureingaben.

## Optional mit L.U.K.A.S. Personal

Der API-Server von Personal muss dieselbe Loopback-Adresse wie der Windows-Prozess erreichen. Ein normaler Docker-Container, WSL mit getrenntem Netzwerk oder Railway hat ein eigenes Loopback. Diese Version bietet keine Fernverbindung. Den Port nicht ins Netz weiterleiten.

1. In diesem Ordner `py -3 -B desktop.py --mcp` starten. Die Konsole zeigt eine private, pro Start wechselnde Adresse auf 127.0.0.1.
2. Sie in Personal unter MCP als Server mit dem Namen `desktop` eintragen. Risikostufe R3 verwenden und nur die beiden unten genannten Werkzeuge freigeben. Die [bestehenden Freigaberegeln](../../docs/engineering/CONNECTOR-CONTRACTS.md) bleiben erhalten. Die Adresse nicht in den Chat kopieren.
3. Beispielauftrag im Chat – „Schlage über desktop_propose_note den Text Hallo Welt vor. Frage anschließend über desktop_note_status mit dem Ticket den Status ab. Wiederhole die Eingabe nicht.“ Die lokale Freigabe am PC bleibt erforderlich. Die gewählte Chat-KI kann Kosten verursachen.
4. Mit Strg+C in der Konsole beenden und die alte Verbindung in Personal entfernen. Der nächste Start erzeugt eine neue Adresse.

| Werkzeug | Eingabe | Ergebnis |
| --- | --- | --- |
| desktop_propose_note | text mit 1 bis 160 druckbaren Zeichen in einer Zeile | Ticket und pending |
| desktop_note_status | ticket aus dem ersten Aufruf | Nur verified bestätigt den Textvergleich. Die Datei wurde nicht gespeichert. |

pending und checking bedeuten, dass der Vorgang noch offen ist. cancelled, expired und blocked sind Abbrüche. Bei unverified ist eine Eingabe möglich. unknown bedeutet, dass es keine Auskunft zu diesem Ticket gibt. Keinen Schreibversuch automatisch wiederholen.

## Grenzen

- Der Server speichert höchstens 64 Ticketzustände im Arbeitsspeicher. Er gibt keine Fensterinhalte, Dateinamen oder Screenshots an Personal zurück. Der Vorschlag selbst steht in der lokalen Konsole und kann beim konfigurierten Chat-Anbieter verarbeitet werden. Keine vertraulichen Daten im Test einsetzen.
- Die lokale Sitzung muss vertrauenswürdig sein. Eine Anwendung mit denselben Benutzerrechten kann Eingaben simulieren. Prozesspfad, Fensterklasse und Fokus sind zusätzliche Prüfungen, kein Schutz vor lokalen Schadprogrammen. Der letzte Fokuscheck und die Windows-Nachricht sind nicht atomar. Notepad kann Tabs selbst wiederherstellen.
- Der Adapter unterstützt klassische Edit-, RichEdit50W- und RichEditD2DPT-Felder im Windows-Editor. Die tatsächliche Kompatibilität hängt von der installierten Version ab. Das Modul bietet noch keine freie Maussteuerung, Bildschirmübertragung, Sprachsteuerung, Fernkopplung oder Dateiverwaltung.

## Tests

Aus diesem Ordner mit `python -B -m unittest -v` ausführen. Die Standardbibliothek genügt. Die Tests simulieren unter anderem Fensterwechsel und verweigerte Freigaben. Auf Windows wird zusätzlich ein eigenes unsichtbares Win32-Textfeld erzeugt und wieder geschlossen. Das ersetzt den manuellen Notepad-Test nicht.

Optional prüft `python -B check_mcp.py` die lokale HTTP-Verbindung mit dem Python-MCP-Client (getestet mit mcp 1.29.0 und httpx). Das Fenster wird dabei simuliert. Für Demo und Server werden diese Pakete nicht benötigt.
