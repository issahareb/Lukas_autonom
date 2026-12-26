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
