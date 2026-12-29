// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"strings"
	"sync/atomic"
	"time"
)

var connection atomic.Pointer[link]

func goal(cmd string) string {
	c := connection.Load()
	if c == nil || !c.ai {
		return "Bitte das Lukas-Modell über /desktop koppeln."
	}
	phase("Lukas verarbeitet den Auftrag …")
	v, ok := ask(modelClient, c, cmd)
	if !ok || connection.Load() != c {
		return "Kein sicherer Plan bestätigt. Kopplung, Modell und Budget prüfen. Nichts ausgeführt."
	}
	if v.Text != "" {
		if workspace == nil {
			return "Arbeitsordner fehlt."
		}
		phase("Speichere den neuen Text und öffne den Editor …")
		return saveDraft(workspace, v.Text).Message
	}
	if parse(cmd).kind == "compose" {
		return "Kein Text geliefert. Nichts ausgeführt."
	}
	var results []string
	for _, app := range v.Apps {
		if connection.Load() != c {
			return "Kopplung beendet. Weitere Schritte gestoppt."
		}
		phase("Öffne " + app)
		msg := launch(app)
		results = append(results, app+" · "+msg)
		if !strings.Contains(msg, "im Vordergrund.") && !strings.Contains(msg, "zustand bestätigt.") {
			break
		}
	}
	return strings.Join(results, " / ")
}
func stateSnapshot() result {
	c := connection.Load()
	s, _ := progress.Load().(string)
	v := result{Message: s}
	if c != nil {
		v.Mode = "paired"
		if c.ai {
			v.Mode = "ai"
		}
	}
	return v
}
func confirmRemote(a action, cmd string, at int64) {
	if !busy.TryLock() {
		return
	}
	defer busy.Unlock()
	label := "Einmalige Anfrage vom gekoppelten Gerät:\n" + cmd
	if a.kind == "window" {
		if !chosen.valid() {
			return
		}
		label += "\nZielfenster: " + chosen.title
	}
	if !consent(label+"\n\nDiese Aktion jetzt zulassen?") || time.Now().UnixMilli()-at >= 30000 {
		return
	}
	if a.kind == "compose" {
		phase(goal(cmd))
		return
	}
	phase(perform(a))
}
