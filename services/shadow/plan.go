// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"
)

type link struct {
	base, key string
	ai        bool
}
type planResult struct {
	Text        string
	Apps        []string
	Unsupported bool
}

// A model can supply plain text or a short sequence of application IDs.
// Never parse its text as commands. The client cannot request a shell,
// arbitrary path, download, install, keystroke or click through this channel.
func ask(client *http.Client, conn *link, cmd string) (planResult, bool) {
	if conn == nil || !conn.ai || len(cmd) > 500 || strings.TrimSpace(cmd) == "" {
		return planResult{}, false
	}
	raw, _ := json.Marshal(map[string]string{"key": conn.key, "cmd": cmd, "id": rand.Text()})
	r, e := client.Post(conn.base+"/api/shadow/plan", "application/json", bytes.NewReader(raw))
	if e != nil {
		return planResult{}, false
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return planResult{}, false
	}
	b, e := io.ReadAll(io.LimitReader(r.Body, 65537))
	if e != nil || len(b) > 65536 {
		return planResult{}, false
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	var v planResult
	if dec.Decode(&v) != nil || dec.Decode(new(any)) != io.EOF || v.Unsupported || len(v.Text) > maxNote || strings.ContainsRune(v.Text, 0) {
		return planResult{}, false
	}
	if v.Text != "" {
		return v, len(v.Apps) == 0 && strings.TrimSpace(v.Text) != ""
	}
	seen := map[string]bool{}
	for _, app := range v.Apps {
		switch app {
		case "notepad", "calc", "mspaint", "word", "excel", "powerpoint", "firefox", "chrome", "edge", "explorer":
		default:
			return planResult{}, false
		}
		if seen[app] {
			return planResult{}, false
		}
		seen[app] = true
	}
	return v, len(v.Apps) > 0 && len(v.Apps) <= 3
}

var modelClient = &http.Client{Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
