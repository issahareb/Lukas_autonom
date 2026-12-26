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
	"strings"
	"sync"
	"time"
)

//go:embed index.html
var page string
var busy sync.Mutex

func run(cmd string) string {
	a := parse(cmd)
	if a.kind == "stop" {
		os.Exit(0)
	}
	if !busy.TryLock() {
		return "Beschäftigt"
	}
	defer busy.Unlock()
	return perform(a)
}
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
			if len(v.Key) != 64 {
				break
			}
			code = v.Key
			continue
		}
		if v.Cmd != "" && time.Now().UnixMilli()-v.At < 3000 && time.Now().UnixMilli()-v.At >= -2000 {
			fmt.Println(run(v.Cmd))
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
		if r.Method != "POST" || r.Header.Get("Origin") != base || r.Header.Get("X-Session") != secret {
			w.WriteHeader(403)
			return
		}
		var v struct{ Cmd, Base, Code string }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&v) != nil {
			w.WriteHeader(400)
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
		if !consent("Nur mit deinem eigenen LUKAS-Server verbinden! " + origin + " darf bis zu 10 Minuten Maus und Tastatur deines PCs fernsteuern. Strg+Alt+F8 beendet die App. Zulassen?") {
			paired.Unlock()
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
