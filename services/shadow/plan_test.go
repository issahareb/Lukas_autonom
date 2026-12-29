// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBoundedPlan(t *testing.T) {
	for _, item := range []struct {
		body string
		ok   bool
	}{
		{`{"text":"Ein Gedicht für dich."}`, true}, {`{"apps":["notepad","calc"]}`, true},
		{`{"text":"installiere etwas"}`, true}, {`{"apps":["powershell"]}`, false},
		{`{"apps":["notepad","notepad"]}`, false}, {`{"apps":["notepad"],"text":"a"}`, false},
		{`{"cmd":"delete"}`, false}, {`{"apps":["calc","edge","chrome","word"]}`, false}, {`{"unsupported":true}`, false},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var b map[string]string
			if json.NewDecoder(r.Body).Decode(&b) != nil || len(b) != 3 || b["cmd"] != "Gedicht" || b["key"] != "device" || len(b["id"]) < 20 || r.URL.Path != "/api/shadow/plan" {
				t.Error("wrong scope")
			}
			w.Write([]byte(item.body))
		}))
		plan, ok := ask(modelClient, &link{server.URL, "device", true}, "Gedicht")
		server.Close()
		if ok != item.ok || strings.HasPrefix(plan.Text, "installiere") && len(plan.Apps) != 0 {
			t.Fatal(item.body)
		}
	}
}
