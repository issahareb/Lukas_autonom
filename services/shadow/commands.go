// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"strconv"
	"strings"
	"unicode"
)

type action struct {
	kind, text string
	keys       []uint16
	x, y       int
}

func parse(s string) action {
	s = strings.TrimSpace(s)
	if len(s) > 500 || strings.IndexFunc(s, unicode.IsControl) >= 0 {
		return action{}
	}
	t := strings.TrimRight(strings.ToLower(s), ".!?")
	if t == "stopp" || t == "stop" || t == "lukas stopp" {
		return action{kind: "stop"}
	}
	if !strings.HasPrefix(t, "lukas ") {
		return action{}
	}
	t = t[6:]
	s = s[6:]
	for _, p := range []string{"schreibe ", "schreib ", "tippe "} {
		if strings.HasPrefix(t, p) {
			return action{kind: "type", text: s[len(p):]}
		}
	}
	for _, p := range []string{"öffne ", "starte ", "suche "} {
		if strings.HasPrefix(t, p) {
			n := strings.TrimSpace(t[len(p):])
			if n == "" {
				return action{}
			}
			if exe := map[string]string{"editor": "notepad", "notepad": "notepad", "rechner": "calc", "taschenrechner": "calc", "paint": "mspaint"}[n]; exe != "" {
				return action{kind: "open", text: exe}
			}
			return action{kind: "find", text: n}
		}
	}
	switch t {
	case "klick", "klicke":
		return action{kind: "click", x: 1, y: 2}
	case "doppelklick":
		return action{kind: "click", x: 2, y: 2}
	case "rechtsklick":
		return action{kind: "click", x: 1, y: 8}
	case "scroll runter", "scrolle runter":
		return action{kind: "wheel", y: -360}
	case "scroll hoch", "scrolle hoch":
		return action{kind: "wheel", y: 360}
	}
	f := strings.Fields(strings.TrimPrefix(t, "maus "))
	if len(f) == 1 || len(f) == 2 {
		n := 60
		if len(f) == 2 {
			n, _ = strconv.Atoi(f[1])
		}
		if n > 0 && n <= 3000 {
			switch f[0] {
			case "links":
				return action{kind: "move", x: -n}
			case "rechts":
				return action{kind: "move", x: n}
			case "hoch", "oben":
				return action{kind: "move", y: -n}
			case "runter", "unten":
				return action{kind: "move", y: n}
			}
		}
	}
	if k := map[string][]uint16{"fenster wechseln": {18, 9}, "kopieren": {17, 67}, "einfügen": {17, 86}, "alles markieren": {17, 65}, "speichern": {17, 83}, "rückgängig": {17, 90}, "neuer tab": {17, 84}, "adresszeile": {17, 76}, "desktop": {91, 68}, "suche": {91, 83}}[t]; k != nil {
		return action{kind: "keys", keys: k}
	}
	keys := map[string]uint16{"enter": 13, "eingabe": 13, "tab": 9, "escape": 27, "abbrechen": 27, "leertaste": 32, "zurück": 8, "entfernen": 46, "links": 37, "oben": 38, "rechts": 39, "unten": 40, "steuerung": 17, "strg": 17, "alt": 18, "shift": 16, "umschalt": 16, "windows": 91, "pos1": 36, "ende": 35}
	var seq []uint16
	for _, k := range strings.Fields(strings.TrimPrefix(t, "taste ")) {
		code := keys[k]
		if len(k) == 1 && (k[0] >= 'a' && k[0] <= 'z' || k[0] >= '0' && k[0] <= '9') {
			code = uint16(strings.ToUpper(k)[0])
		}
		if strings.HasPrefix(k, "f") {
			if i, _ := strconv.Atoi(k[1:]); i >= 1 && i <= 12 {
				code = uint16(111 + i)
			}
		}
		if code == 0 || len(seq) > 3 {
			return action{}
		}
		seq = append(seq, code)
	}
	if len(seq) == 0 {
		return action{}
	}
	return action{kind: "keys", keys: seq}
}
