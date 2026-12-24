# SPDX-License-Identifier: AGPL-3.0-only
"""Run the Windows demo by default. Local MCP must be selected explicitly."""
import argparse
import json
import sys
import time
from session import Session


def review(session, preview, desktop):
    print("\nL.U.K.A.S. Desktop | Einmalige Vorschau | 45 Sekunden")
    print("Nur in ein leeres Notepad-Textfeld. Keine Datei wird gespeichert.")
    print("Text:", json.dumps(preview.text, ensure_ascii=False), flush=True)
    try:
        selected = desktop.wait_for_choice(session, preview)
        if selected is None:
            session.reject(preview)
        else:
            session.execute_once(preview, desktop, selected)
    except OSError:
        session.reject(preview)
        print("Windows-Zugriff oder Tastenkürzel nicht verfügbar.")
    state = session.status(preview.ticket)
    print({"verified": "Text eingefügt und geprüft.",
           "blocked": "Falsches Fenster, Tab nicht leer oder Ziel gewechselt.",
           "cancelled": "Abgebrochen oder kein unterstütztes Textfeld gewählt.",
           "expired": "Zeit abgelaufen.",
           "unverified": "Ergebnis unklar. Bitte selbst prüfen. Keine Wiederholung."}[state],
          flush=True)
    return state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mcp", action="store_true", help="Lokale Verbindung zu L.U.K.A.S. Personal")
    options = parser.parse_args()
    if sys.platform != "win32" or sys.maxsize < 2**32 or not sys.stdout.isatty():
        parser.error("Bitte mit 64-Bit-Python in einer interaktiven Windows-Konsole starten.")
    import windows
    session = Session()
    try:
        if not options.mcp:
            demo = session.propose("Hallo! L.U.K.A.S. Desktop ist bereit.")
            return 0 if review(session, demo, windows) == "verified" else 1
        from bridge import Bridge
        with Bridge(session) as server:
            print("Private MCP-Adresse für diese Sitzung (nicht teilen):", server.url)
            print("Warte auf Vorschläge. Strg+C in dieser Konsole beendet den Dienst.", flush=True)
            while True:
                preview = session.current()
                if preview:
                    review(session, preview, windows)
                time.sleep(0.1)
    except KeyboardInterrupt:
        print("\nBeendet. Bereits ausgeführte Eingaben bleiben bestehen.")
        return 130
    finally:
        session.close()


if __name__ == "__main__":
    sys.exit(main())
