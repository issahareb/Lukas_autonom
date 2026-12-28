// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import "testing"

func TestNatural(t *testing.T) {
	for s, want := range map[string]string{
		"Lukas, könntest du mir bitte den Editor öffnen?": "open",
		"Öffne den Editor.": "open", "Mach mal den Editor auf": "open", "Starte bitte den Rechner": "open",
		"Kannst du bitte das Fenster maximieren?": "window", "Hol den Editor nach vorne": "editor",
		"Mach ihn wieder groß": "window", "Minimiere das Fenster": "window",
		"Schreibe mir ein kurzes Gedicht in den Editor.": "compose",
		"Lukas schreib mir ein kurzes Gedicht":           "compose",
		"Schreibe bitte im Editor einen Brief an Anna":   "compose",
		"Schreib in den Editor: Hallo Issa!":             "note",
		"Öffne den Editor doch nicht":                    "", "Lukas öffne den Editor nicht": "", "Lukas, bitte nicht klicken": "",
		"Lukas öffne Editor und lösche etwas": "", "Klick": "", "Taste Enter": "", "Schreib mir nichts": "",
	} {
		if got := parse(s); got.kind != want {
			t.Errorf("%q: got %q want %q", s, got.kind, want)
		}
	}
	if parse("Schreib in den Editor: Hallo Issa!").text != "Hallo Issa!" {
		t.Error("dictation changed")
	}
}
func TestLocalDraftPreview(t *testing.T) {
	for _, s := range []string{"Schreibe mir ein kurzes Gedicht in den Editor.", "Öffne den Editor und schreib dort ein kurzes Gedicht", "Könntest du mir ein Gedicht in den Editor schreiben?"} {
		r := preview(s)
		if r.Mode != "compose" || r.Content == "" || remoteAllowed(parse(s)) || needsArm(parse(s)) {
			t.Fatalf("expected a local preview: %s", s)
		}
	}
	if r := preview("Schreibe mir ein Gedicht über Berge"); r.Content != "" || r.Mode != "compose" {
		t.Fatal("must not present a template as a custom answer")
	}
	if preview("Öffne den Editor nicht").Mode != "" {
		t.Fatal("negation")
	}
}
