// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
)

var slug = regexp.MustCompile(`^[a-zA-Z0-9._:-]{1,100}$`)

type reply struct {
	Text  string `json:"text,omitempty"`
	State string `json:"state"`
}

func catalog(access string) []string {
	req, _ := http.NewRequest("GET", resource+"/models", nil)
	req.Header.Set("Authorization", "Bearer "+access)
	r, e := client.Do(req)
	if e != nil {
		return nil
	}
	defer r.Body.Close()
	var c struct {
		Models []struct{ Visibility, Slug string }
	}
	if r.StatusCode != 200 || json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&c) != nil {
		return nil
	}
	var models []string
	for _, m := range c.Models {
		if m.Visibility == "list" && slug.MatchString(m.Slug) {
			models = append(models, m.Slug)
			if len(models) >= 100 {
				break
			}
		}
	}
	return models
}
func readStream(body io.Reader) reply {
	scanner := bufio.NewScanner(io.LimitReader(body, 16<<20))
	scanner.Buffer(make([]byte, 4096), 2<<20)
	for scanner.Scan() {
		data, ok := strings.CutPrefix(scanner.Text(), "data:")
		if !ok {
			continue
		}
		type failure struct{ Code string }
		var ev struct {
			Type, Code string
			Error      failure
			Response   struct {
				Status string
				Error  failure
				Output []struct {
					Type, Role string
					Content    []struct{ Type, Text string }
				}
			}
		}
		if json.Unmarshal([]byte(data), &ev) != nil {
			break
		}
		switch ev.Type {
		case "response.failed", "response.incomplete", "error":
			for _, code := range []string{ev.Code, ev.Error.Code, ev.Response.Error.Code} {
				if code == "subscription_sharing_usage_limit_exceeded" {
					return reply{State: "limit"}
				}
			}
			return reply{State: "failed"}
		case "response.completed":
			if ev.Response.Status != "completed" {
				return reply{State: "failed"}
			}
			var lines []string
			for _, item := range ev.Response.Output {
				if item.Type != "message" || item.Role != "assistant" {
					continue
				}
				for _, part := range item.Content {
					if part.Type == "output_text" {
						lines = append(lines, part.Text)
					}
				}
			}
			text := strings.Join(lines, "\n")
			if strings.TrimSpace(text) == "" || len(text) > 64000 {
				return reply{State: "failed"}
			}
			return reply{Text: text, State: "done"}
		}
	}
	return reply{State: "interrupted"}
}
func infer(ctx context.Context, access, model, prompt string) reply {
	data, _ := json.Marshal(map[string]any{
		"model": model, "store": false, "stream": true,
		"instructions": "Write the requested answer in the user's language. You can reason and draft text only. You have no tools, live browsing, computer or business data. Never claim to have performed external actions.",
		"input":        []map[string]string{{"role": "user", "content": prompt}},
	})
	req, _ := http.NewRequestWithContext(ctx, "POST", resource+"/responses", bytes.NewReader(data))
	req.Header.Set("Authorization", "Bearer "+access)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	res, e := (&http.Client{CheckRedirect: noRedirect}).Do(req)
	if e != nil {
		return reply{State: "interrupted"}
	}
	defer res.Body.Close()
	if res.StatusCode == 429 {
		return reply{State: "limit"}
	}
	if res.StatusCode != 200 {
		return reply{State: "failed"}
	}
	return readStream(res.Body)
}
