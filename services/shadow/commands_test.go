// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import "testing"

func TestVoice(t *testing.T) {
	for s, k := range map[string]string{"Lukas öffne Notepad.": "open", "Lukas öffne Photoshop": "find", "Lukas schreibe Hallo!": "type", "Lukas Taste Steuerung Shift S": "keys", "Lukas Taste links": "keys", "Lukas Maus rechts 140": "move", "Lukas rechtsklick": "click", "Stopp": "stop", "klick": "", "Lukas schreibe x\ny": "", "Lukas Maus hoch 4000": "", "Lukas lösche alles": ""} {
		if parse(s).kind != k {
			t.Error(s)
		}
	}
}

func TestScope(t *testing.T) {
	for s, kind := range map[string]string{"Lukas öffne Explorer": "open", "Lukas starte Word": "open", "Lukas öffne Arbeitsordner": "open", "Lukas Fenster minimieren": "window", "Lukas Fenster anzeigen": "window", "Lukas Fenster wiederherstellen": "window", "Lukas Fenster maximieren": "window", "Lukas Eingabe sperren": "lock", "Lukas Stop": "stop"} {
		a := parse(s)
		if a.kind != kind || needsArm(a) || remoteAllowed(a) != (kind == "open" || kind == "window") {
			t.Error(s)
		}
	}
	for _, s := range []string{"Lukas Taste Enter", "Lukas schreibe Hallo", "Lukas links", "Lukas Klick", "Lukas scroll hoch", "Lukas öffne nichtInstalliert"} {
		if a := parse(s); remoteAllowed(a) || !needsArm(a) {
			t.Error(s)
		}
	}
}
