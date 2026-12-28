// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"
)

//go:embed index.html
var page string
var busy sync.Mutex
var armedUntil time.Time

func run(cmd string) string {
	a := parse(cmd)
	if a.kind == "stop" {
		os.Exit(0)
	}
	if !busy.TryLock() {
		return "Beschäftigt"
	}
	defer busy.Unlock()
	if a.kind == "lock" {
		armedUntil = time.Time{}
		return "Eingabe gesperrt."
	}
	if needsArm(a) && !time.Now().Before(armedUntil) {
		return "Bitte Tastatur und Maus am PC für 60 Sekunden freigeben."
	}
	return perform(a)
}
func localAction(v request) result {
	if v.Op == "heartbeat" {
		return result{Mode: "ready"}
	}
	if v.Op == "preview" {
		return preview(v.Cmd)
	}
	if !busy.TryLock() {
		return result{Message: "Beschäftigt"}
	}
	defer busy.Unlock()
	switch v.Op {
	case "arm":
		if !consent("Tastatur und Maus für 60 Sekunden freigeben? Auch Hintergrundsprache kann Aktionen im aktiven Fenster auslösen.") {
			return result{Message: "Freigabe abgelehnt."}
		}
		armedUntil = time.Now().Add(time.Minute)
		return result{Message: "Lokale Eingabe für 60 Sekunden freigegeben."}
	case "lock":
		armedUntil = time.Time{}
		return result{Message: "Eingabe gesperrt."}
	case "launch":
		return result{Message: launch(v.Name)}
	case "windows":
		return listWindows()
	case "select", "focus", "minimize", "maximize", "restore":
		return result{Message: windowAction(targets[v.Window], v.Op)}
	}
	if workspace == nil {
		return result{Message: "Arbeitsordner nicht verfügbar."}
	}
	if v.Op == "saveDraft" {
		return saveDraft(workspace, v.Text)
	}
	return fileAction(workspace, v)
}

var deviceKey = regexp.MustCompile("^[0-9a-f]{64}$")

func remote(base, code string) {
	client := http.Client{Timeout: 24 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for i := 0; ; i++ {
		path := "wait"
		if i == 0 {
			path = "claim"
		}
		r, e := client.Post(base+"/api/shadow/"+path, "application/json", strings.NewReader(`{"key":"`+code+`"}`))
		if e != nil {
			break
		}
		var v struct {
			Key, Cmd string
			At       int64
		}
		err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 2048)).Decode(&v)
		r.Body.Close()
		if err != nil || r.StatusCode != 200 {
			break
		}
		if i == 0 {
			if !deviceKey.MatchString(v.Key) {
				break
			}
			code = v.Key
			continue
		}
		if v.Cmd != "" && time.Now().UnixMilli()-v.At < 3000 && time.Now().UnixMilli()-v.At >= -2000 {
			a := parse(v.Cmd)
			if a.kind == "stop" {
				os.Exit(0)
			}
			// The relay cannot read local files or window titles. Never translate
			// remote input into raw pointer, keystroke or arbitrary text events.
			if !remoteAllowed(a) {
				fmt.Println("Nur Programmstart und Fenstersteuerung über die Kopplung.")
				continue
			}
			if !busy.TryLock() {
				continue
			}
			prompt := "Einmalige Anfrage vom gekoppelten Gerät:\n" + v.Cmd
			if a.kind == "window" {
				if !chosen.valid() {
					busy.Unlock()
					continue
				}
				prompt += "\nZielfenster: " + chosen.title
			}
			if consent(prompt+"\n\nDiese Aktion jetzt zulassen?") && time.Now().UnixMilli()-v.At < 30000 {
				fmt.Println(perform(a))
			}
			busy.Unlock()
		}
	}
	fmt.Println("Fernsteuerung beendet. Für eine neue Kopplung neu starten.")
}
func serve() {
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		panic(e)
	}
	base := "http://" + l.Addr().String()
	secret := rand.Text()
	var paired sync.Mutex
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if r.Host != l.Addr().String() {
			w.WriteHeader(403)
			return
		}
		if r.Method == "GET" && r.URL.Path == "/" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, page)
			return
		}
		if r.URL.Path != "/" || r.Method != "POST" || r.Header.Get("Origin") != base || r.Header.Get("X-Session") != secret {
			w.WriteHeader(403)
			return
		}
		var v request
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 200000)).Decode(&v) != nil {
			w.WriteHeader(400)
			return
		}
		if v.Op != "" {
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(localAction(v))
			return
		}
		if v.Cmd != "" {
			fmt.Fprint(w, run(v.Cmd))
			return
		}
		u, e := url.Parse(v.Base)
		if e != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || len(v.Code) != 16 || strings.Trim(v.Code, "0123456789abcdef") != "" {
			fmt.Fprint(w, "Adresse oder Code ungültig")
			return
		}
		if !paired.TryLock() {
			fmt.Fprint(w, "Bereits gekoppelt oder Kopplung versucht. EXE neu starten.")
			return
		}
		origin := "https://" + u.Host
		if !consent("Nur mit deinem eigenen LUKAS-Server verbinden! " + origin + " darf bis zu 10 Minuten Programmstarts und Fensteraktionen anfragen. Jede Aktion wird am PC bestätigt. Strg+Alt+F8 beendet die App. Zulassen?") {
			paired.Unlock()
			fmt.Fprint(w, "Kopplung abgelehnt.")
			return
		}
		go remote(origin, v.Code)
		fmt.Fprint(w, "Kopplung gestartet. Status am Handy prüfen.")
	})
	fmt.Println("L.U.K.A.S. Desktop | Strg+Alt+F8 oder Konsole schließen zum Beenden. Automatisches Ende nach 10 Minuten.")
	time.AfterFunc(10*time.Minute, func() { os.Exit(0) })
	if exec.Command(os.Getenv("SystemRoot")+"\\System32\\rundll32.exe", "url.dll,FileProtocolHandler", base+"/#"+secret).Start() != nil {
		fmt.Println(base + "/#" + secret)
	}
	(&http.Server{Handler: h, ReadHeaderTimeout: 4 * time.Second}).Serve(l)
}
