// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"regexp"
	"strings"
	"unicode"
)

var (
	dictationIntro = regexp.MustCompile("(?i)^(?:lukas[, ]+)?(?:bitte )?")
	wakeComma      = regexp.MustCompile("(?i)^lukas, +")
	draftIntro     = regexp.MustCompile("^(?:öffne|starte) (?:bitte )?(?:den )?(?:editor|notepad) und (?:dann )?")
	intro          = regexp.MustCompile("^(?:(?:hey )?lukas[, ]+)?(?:(?:kannst|könntest|würdest) du |ich möchte (?:gerne )?)?(?:(?:mir|bitte|mal|doch) )*")
	openForm       = regexp.MustCompile("^(?:(?:öffne|öffnen|starte|start|mach|mache) )?(?:(?:mir|bitte|mal|doch|den|die|das) )*(?:windows |microsoft )?([a-zäöüß-]+)(?: (?:auf|starten|öffnen))?$")
	negative       = regexp.MustCompile("(^| )(nicht|nie|niemals|kein(e[nsmr]?)?|nichts|abbrechen|statt|ohne)( |$)")
	dictate        = regexp.MustCompile("(?i)^(?:schreib[e]?|tippe|schreiben)(?: bitte)? (?:in den|im) (?:editor|notepad)(?: *: *| +)(.+)$")
	writing        = regexp.MustCompile("^(?:schreibe?|schreiben|verfasse?|verfassen|erstelle?|erstellen|formuliere?|formulieren|dichte|dichten) ")
	verse          = regexp.MustCompile("^(?:(?:schreibe?|schreiben|verfasse|erstelle?|dichte) )?(?:(?:doch|mir|mal|bitte|ein|kurzes|kleines|schönes|in den editor|im editor) )*gedicht(?: in den editor| im editor)?(?: schreiben| verfassen| dichten)?$")
)

func parse(s string) action {
	s = strings.TrimSpace(s)
	if s == "" || len(s) > 500 || strings.IndexFunc(s, unicode.IsControl) >= 0 {
		return action{}
	}
	plain := strings.Join(strings.Fields(s), " ")
	t := strings.TrimRight(strings.ToLower(plain), ".!?")
	if g, ok := softwareGoal(t); ok {
		kind := "download"
		if g.install {
			kind = "install"
		}
		return action{kind: kind, text: t}
	}
	if t == "stop" || t == "stopp" {
		return action{kind: "stop"}
	}
	t = strings.TrimSuffix(t, " bitte")
	if text := dictate.FindStringSubmatch(dictationIntro.ReplaceAllString(s, "")); text != nil && (strings.Contains(s, ":") || !strings.HasPrefix(strings.ToLower(text[1]), "ein")) {
		return action{kind: "note", text: text[1]}
	}
	n := intro.ReplaceAllString(t, "")
	if negative.MatchString(n) {
		return action{}
	}
	// A compound writing request must remain a draft, never raw typing.
	task := draftIntro.ReplaceAllString(n, "")
	task = strings.ReplaceAll(task, " dort ", " ")
	if verse.MatchString(task) || writing.MatchString(task) && (strings.Contains(n, "editor") || strings.Contains(n, "notepad") || strings.HasPrefix(strings.SplitN(task, " ", 2)[1], "mir ") || strings.Contains(task, " ein")) {
		return action{kind: "compose", text: task}
	}
	switch n {
	case "hol ihn nach vorne", "bring ihn nach vorne", "hol den editor in den vordergrund", "zeige mir den editor", "zeig mir den editor", "hol den editor nach vorne", "zeige den editor", "zeig den editor", "editor anzeigen", "bring den editor nach vorne", "hol den editor nach vorn":
		return action{kind: "editor"}
	case "mach es groß", "mach es wieder groß", "maximiere ihn", "maximiere es", "mach das fenster größer", "maximiere das fenster", "mach das fenster groß", "mach ihn groß", "mach es größer", "mach ihn wieder groß", "das fenster maximieren", "fenster maximieren":
		return action{kind: "window", text: "maximize"}
	case "minimiere ihn", "minimiere es", "mach es klein", "minimiere das fenster", "mach das fenster klein", "mach ihn klein", "das fenster minimieren", "fenster minimieren":
		return action{kind: "window", text: "minimize"}
	case "stelle das fenster wieder her", "stell es wieder her", "fenster wiederherstellen", "das fenster wiederherstellen":
		return action{kind: "window", text: "restore"}
	case "hol das fenster nach vorne", "fenster anzeigen", "zeig das fenster":
		return action{kind: "window", text: "focus"}
	}
	if m := openForm.FindStringSubmatch(n); m != nil && (strings.HasPrefix(n, "öffne ") || strings.HasPrefix(n, "starte ") || strings.HasPrefix(n, "start ") || strings.HasSuffix(n, " auf") && strings.HasPrefix(n, "mach") || strings.HasSuffix(n, " öffnen") || strings.HasSuffix(n, " starten")) {
		if a := parseExplicit("lukas öffne " + m[1]); a.kind == "open" {
			return a
		}
	}
	// Preserve the activation word and the separate local grant for raw input.
	a := parseExplicit(wakeComma.ReplaceAllString(s, "Lukas "))
	if a.kind == "find" && (strings.Contains(n, " und ") || strings.ContainsAny(n, ",;")) {
		return action{}
	}
	return a
}

func preview(s string) result {
	a := parse(s)
	label := map[string]string{"download": "WinGet-Paket nur herunterladen", "install": "Paket ermitteln und Installation bestätigen lassen", "open": "Programm öffnen", "window": "Fenster steuern", "editor": "Editor anzeigen", "stop": "Sitzung beenden", "lock": "Eingabe sperren", "note": "Text im Editor vorbereiten", "compose": "Textentwurf vorbereiten", "type": "Text ins aktive Fenster tippen", "keys": "Tastenkombination", "wheel": "Scrollen", "move": "Maus bewegen", "click": "Mausklick", "find": "Windows-Suche"}[a.kind]
	if label == "" {
		return result{Message: "Nicht eindeutig. Versuche „Öffne bitte den Editor“ oder „Schreibe in den Editor: Hallo“."}
	}
	if a.kind == "open" || a.kind == "window" {
		title := map[string]string{"notepad": "Editor", "maximize": "Maximieren", "minimize": "Minimieren", "focus": "Anzeigen", "restore": "Wiederherstellen", "calc": "Rechner", "mspaint": "Paint"}[a.text]
		if title == "" {
			title = a.text
		}
		label += " · " + title
	}
	if needsArm(a) {
		label += " · lokale Eingabefreigabe erforderlich"
	}
	v := result{Mode: a.kind, Message: label}
	if a.kind == "note" {
		v.Content = a.text
	}
	if a.kind == "compose" && verse.MatchString(a.text) {
		v.Content = "Am Fenster glüht ein Streifen Licht,\r\ndie Stadt erwacht und merkt es nicht.\r\nEin Spatz probiert den ersten Ton,\r\nder Morgen summt die Antwort schon."
		v.Message = "Lokale Gedichtvorlage · vor dem Öffnen prüfen"
	}
	return v
}
