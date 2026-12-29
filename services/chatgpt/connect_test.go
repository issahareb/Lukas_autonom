// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/go-jose/go-jose/v4"
)

func TestSignIn(t *testing.T) {
	a := attempt{host: "urn:uuid:synthetic", state: "state", nonce: "nonce", verifier: rand.Text() + rand.Text(), redirect: "http://127.0.0.1:7777/auth/callback"}
	u, e := url.Parse(a.authorize())
	if e != nil || u.Query().Get("client_id") != dynamic || u.Query().Get("code_challenge_method") != "S256" || len(u.Query().Get("code_challenge")) != 43 || strings.Contains(u.String(), a.verifier) {
		t.Fatal("PKCE")
	}
	q := url.Values{"code": {"test"}, "client_id": {"oaiapp_mock"}, "state": {"state"}}
	if form, e := a.callback(q); e != nil || form.Get("client_id") != "oaiapp_mock" || form.Get("code_verifier") != a.verifier {
		t.Fatal("exchange")
	}
	for _, bad := range []string{"state=other&code=x&client_id=oaiapp_mock", "state=state&code=x", "state=state&code=x&error=access_denied&client_id=oaiapp_mock", "state=state&code=x&client_id=dynamic_agent_client"} {
		v, _ := url.ParseQuery(bad)
		if _, e := a.callback(v); e == nil {
			t.Error(bad)
		}
	}
	a.previous = registration{"oaiapp_second", "example"}
	if _, e := a.callback(q); e == nil {
		t.Fatal("client changed")
	}
	q.Del("client_id")
	if form, e := a.callback(q); e != nil || form.Get("client_id") != "oaiapp_second" {
		t.Error("returning account")
	}
}
func TestIdentityAndScope(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: key}, nil)
	if err != nil {
		t.Fatal(err)
	}
	payload, _ := json.Marshal(map[string]any{"iss": issuer, "sub": "alice", "nonce": "session", "aud": "oaiapp_test", "exp": time.Now().Unix() + 300})
	sig, err := signer.Sign(payload)
	if err != nil {
		t.Fatal(err)
	}
	token, _ := sig.CompactSerialize()
	keys := &oidc.StaticKeySet{PublicKeys: []crypto.PublicKey{&key.PublicKey}}
	g := grant{Access: "test", Identity: token, Seconds: 3600, Type: "Bearer", Scope: "resource.invoke chatgpt.tokens.use.direct"}
	a := attempt{nonce: "session"}
	verify := func(id string) bool { _, e := a.verify(context.Background(), g, id, keys); return e == nil }
	if !verify("oaiapp_test") || verify("oaiapp_other") {
		t.Fatal("audience")
	}
	a.nonce = "other"
	if verify("oaiapp_test") {
		t.Fatal("nonce")
	}
	a.nonce = "session"
	a.previous.Subject = "bob"
	if verify("oaiapp_test") {
		t.Fatal("account")
	}
	a.previous.Subject = "alice"
	g.Scope = "resource.invoke"
	if verify("oaiapp_test") {
		t.Fatal("missing permission")
	}
}

const complete = `data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}]}}`

func TestStream(t *testing.T) {
	for body, state := range map[string]string{
		complete: "done",
		`data: {"type":"response.output_text.delta","delta":"incomplete"}`:                                           "interrupted",
		`data: {"type":"response.incomplete"}`:                                                                       "failed",
		`data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}`: "limit",
		`data: {"type":"response.completed","response":{"status":"failed"}}`:                                         "failed",
	} {
		result := readStream(strings.NewReader(body))
		if result.State != state || (state != "done" && result.Text != "") {
			t.Errorf("%v", result)
		}
	}
}

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }
func TestOnePlanRequest(t *testing.T) {
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	calls := 0
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Header.Get("Authorization") != "Bearer synthetic" || r.URL.String() != resource+"/responses" {
			t.Fatal("wrong origin or credential")
		}
		var payload map[string]any
		if json.NewDecoder(r.Body).Decode(&payload) != nil || payload["store"] != false || payload["stream"] != true || payload["tools"] != nil || payload["background"] != nil {
			t.Fatal("payload")
		}
		return &http.Response{StatusCode: 429, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	if infer(context.Background(), "synthetic", "test", "prompt").State != "limit" || calls != 1 {
		t.Fatal("unexpected fallback")
	}
}
func TestPairing(t *testing.T) {
	suffix := "/chatgpt#" + strings.Repeat("a", 24)
	for _, base := range []string{"http://example.org", "https://user:pass@example.org", "file:///tmp", "https://example.org/path"} {
		if _, _, ok := parsePair(base + suffix); ok {
			t.Error(base)
		}
	}
	if base, _, ok := parsePair("https://example.org" + suffix); !ok || base != "https://example.org" {
		t.Fatal("pair")
	}
}
