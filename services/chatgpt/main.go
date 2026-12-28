// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
)

func openBrowser(address string) error {
	switch runtime.GOOS {
	case "windows":
		return exec.Command(os.Getenv("SystemRoot")+`\System32\rundll32.exe`, "url.dll,FileProtocolHandler", address).Start()
	case "darwin":
		return exec.Command("/usr/bin/open", address).Start()
	default:
		return exec.Command("xdg-open", address).Start()
	}
}

var pairing = regexp.MustCompile(`^[0-9a-f]{24}$`)
var ticket = regexp.MustCompile(`^[0-9a-f]{64}$`)

func parsePair(line string) (string, string, bool) {
	u, e := url.Parse(line)
	if e != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Path != "/chatgpt" || !pairing.MatchString(u.Fragment) {
		return "", "", false
	}
	if u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost")) {
		return "", "", false
	}
	return u.Scheme + "://" + u.Host, u.Fragment, true
}

type message struct {
	Key, ID, Model, Prompt string
	Accepted               bool
}

func post(base, op string, payload any) (message, bool) {
	data, _ := json.Marshal(payload)
	r, e := client.Post(base+"/api/plan/"+op, "application/json", bytes.NewReader(data))
	if e != nil {
		return message{}, false
	}
	defer r.Body.Close()
	var m message
	if r.StatusCode != 200 || json.NewDecoder(io.LimitReader(r.Body, 100000)).Decode(&m) != nil {
		return message{}, false
	}
	return m, true
}
func worker(ctx context.Context, base, key, access string, models []string, until time.Time) {
	seen := map[string]bool{}
	for len(seen) < 10 && time.Now().Before(until) {
		select {
		case <-ctx.Done():
			return
		case <-time.After(4 * time.Second):
		}
		m, ok := post(base, "poll", map[string]string{"key": key})
		if !ok {
			return
		}
		if m.ID == "" {
			continue
		}
		if ctx.Err() != nil || seen[m.ID] || len(m.ID) != 36 || !slices.Contains(models, m.Model) || m.Prompt == "" || len(m.Prompt) > 32000 || time.Now().After(until) {
			return
		}
		seen[m.ID] = true
		fmt.Println("Auftrag / Task", len(seen), m.Model)
		answer := runTask(ctx, base, key, m, access)
		if answer.State == "cancelled" {
			continue
		}
		result, ok := post(base, "finish", map[string]string{"key": key, "id": m.ID, "state": answer.State, "text": answer.Text})
		if !ok || !result.Accepted {
			return
		}
		fmt.Println("Status:", answer.State)
		if answer.State != "done" {
			return
		}
	}
}
func runTask(parent context.Context, base, key string, m message, access string) reply {
	ctx, cancel := context.WithTimeout(parent, 90*time.Minute)
	defer cancel()
	ch := make(chan reply, 1)
	go func() { ch <- infer(ctx, access, m.Model, m.Prompt) }()
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return reply{State: "interrupted"}
		case answer := <-ch:
			return answer
		case <-tick.C:
			status, ok := post(base, "poll", map[string]string{"key": key, "id": m.ID})
			if !ok {
				return reply{State: "interrupted"}
			}
			if status.ID != m.ID {
				return reply{State: "cancelled"}
			}
		}
	}
}
func main() {
	reader := bufio.NewReader(os.Stdin)
	ask := func(label string) string {
		fmt.Println(label)
		line, _ := reader.ReadString('\n')
		return strings.TrimSpace(line)
	}
	defer ask("Enter zum Schließen / Press Enter to close")
	fmt.Println("L.U.K.A.S. Connect · Nur das eigene Dashboard koppeln. / Pair only your own dashboard.")
	base, code, ok := parsePair(ask("Kopplungstext aus dem Dashboard / Pairing text:"))
	if !ok {
		fmt.Println("Ungültig / Invalid")
		return
	}
	p, path, e := load()
	if e != nil {
		fmt.Println("Profil nicht verfügbar / Profile unavailable")
		return
	}
	var prev registration
	if len(p.Accounts) > 0 {
		for i, r := range p.Accounts {
			fmt.Printf("%d. ChatGPT …%s\n", i+1, r.Client[max(0, len(r.Client)-7):])
		}
		n, e := strconv.Atoi(ask("Konto / Account (0 = neu / new)"))
		if e != nil || n < 0 || n > len(p.Accounts) {
			return
		}
		if n != 0 {
			prev = p.Accounts[n-1]
			if !clientID.MatchString(prev.Client) || prev.Subject == "" {
				return
			}
		}
	}
	fmt.Println("Dashboard:", base)
	fmt.Println("Bis zu 10 Textaufträge, auch bei geschlossenem Tab. Das Dashboard sieht Anfragen und Ergebnisse. Abo-Limits und ggf. Guthaben gelten.")
	fmt.Println("Up to 10 text tasks, even with the tab closed. Dashboard sees prompts and results. Plan limits and credits may apply.")
	if confirm := strings.ToLower(ask("Continue with ChatGPT? [ja/yes]")); confirm != "ja" && confirm != "yes" {
		return
	}
	g, reg, e := signIn(p.Host, prev)
	if e != nil {
		fmt.Println(denied)
		return
	}
	defer revoke(g, reg.Client)
	if !slices.Contains(p.Accounts, reg) {
		for _, r := range p.Accounts {
			if r.Client == reg.Client {
				return
			}
		}
		p.Accounts = append(p.Accounts, reg)
		if save(path, p) != nil {
			return
		}
	}
	until := time.Now().Add(time.Duration(min(3300, g.Seconds-30)) * time.Second)
	models := catalog(g.Access)
	if len(models) == 0 {
		fmt.Println("Keine Modelle / No models")
		return
	}
	fmt.Println("ChatGPT …" + reg.Client[len(reg.Client)-7:])
	m, ok := post(base, "claim", map[string]any{"key": code, "models": models})
	if !ok || !ticket.MatchString(m.Key) {
		fmt.Println("Kopplung fehlgeschlagen / Pairing failed")
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	fmt.Println("Verbunden · Strg+C zum Beenden / Connected · Ctrl+C to stop")
	worker(ctx, base, m.Key, g.Access, models, until)
	fmt.Println("Verbindung beendet / Disconnected")
}
