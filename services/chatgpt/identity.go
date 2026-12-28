// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
)

const issuer = "https://auth.openai.com"
const resource = "https://api.openai.com/v1"
const dynamic = "dynamic_agent_client"

var denied = errors.New("ChatGPT sign-in or plan permission not confirmed")
var clientID = regexp.MustCompile(`^oaiapp_[A-Za-z0-9_-]{1,200}$`)
var client = &http.Client{Timeout: 20 * time.Second, CheckRedirect: noRedirect}

func noRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

type registration struct{ Client, Subject string }
type profile struct {
	Host     string
	Accounts []registration
}
type grant struct {
	Access   string `json:"access_token"`
	Refresh  string `json:"refresh_token"`
	Identity string `json:"id_token"`
	Type     string `json:"token_type"`
	Scope    string `json:"scope"`
	Seconds  int    `json:"expires_in"`
}

func save(path string, p profile) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".profile-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	e := json.NewEncoder(f).Encode(p)
	if err = f.Close(); err != nil {
		return err
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), path)
}
func load() (profile, string, error) {
	var p profile
	dir, e := os.UserConfigDir()
	if e != nil {
		return p, "", e
	}
	dir = filepath.Join(dir, "Lukas-Connect")
	if e = os.MkdirAll(dir, 0700); e != nil {
		return p, "", e
	}
	path := filepath.Join(dir, "profile.json")
	data, e := os.ReadFile(path)
	if os.IsNotExist(e) {
		id := make([]byte, 16)
		rand.Read(id)
		id[6] = id[6]&15 | 64
		id[8] = id[8]&63 | 128
		p.Host = fmt.Sprintf("urn:uuid:%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:])
		return p, path, save(path, p)
	}
	if e != nil || json.Unmarshal(data, &p) != nil || !strings.HasPrefix(p.Host, "urn:uuid:") {
		return p, path, denied
	}
	return p, path, nil
}

type attempt struct {
	host, state, nonce, verifier, redirect string
	previous                               registration
}

func (a attempt) authorize() string {
	hash := sha256.Sum256([]byte(a.verifier))
	q := url.Values{"response_type": {"code"}, "resource": {resource}, "ext_agent_host_id": {a.host},
		"scope": {"openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"},
		"state": {a.state}, "nonce": {a.nonce}, "code_challenge_method": {"S256"},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(hash[:])}, "redirect_uri": {a.redirect}}
	if a.previous.Client == "" {
		q.Set("client_id", dynamic)
		q.Set("agent_name_hint", "L.U.K.A.S.")
	} else {
		q.Set("client_id", a.previous.Client)
	}
	return issuer + "/api/accounts/authorize?" + q.Encode()
}
func (a attempt) callback(q url.Values) (url.Values, error) {
	if len(q["state"]) != 1 || q.Get("state") != a.state || q.Has("error") || len(q["code"]) != 1 || q.Get("code") == "" || len(q["client_id"]) > 1 {
		return nil, denied
	}
	id := q.Get("client_id")
	if !q.Has("client_id") {
		id = a.previous.Client
	}
	if !clientID.MatchString(id) || (a.previous.Client != "" && id != a.previous.Client) {
		return nil, denied
	}
	return url.Values{"grant_type": {"authorization_code"}, "client_id": {id}, "code": {q.Get("code")}, "code_verifier": {a.verifier}, "redirect_uri": {a.redirect}, "resource": {resource}}, nil
}
func (a attempt) verify(ctx context.Context, g grant, id string, keys oidc.KeySet) (registration, error) {
	cfg := &oidc.Config{ClientID: id, SupportedSigningAlgs: []string{"RS256"}}
	identity, e := oidc.NewVerifier(issuer, keys, cfg).Verify(ctx, g.Identity)
	if e != nil || identity.Subject == "" || identity.Nonce != a.nonce || (a.previous.Subject != "" && identity.Subject != a.previous.Subject) || (len(identity.Audience) != 1) {
		return registration{}, denied
	}
	for _, scope := range []string{"resource.invoke", "chatgpt.tokens.use.direct"} {
		if !slices.Contains(strings.Fields(g.Scope), scope) {
			return registration{}, denied
		}
	}
	if g.Access == "" || g.Seconds < 60 || !strings.EqualFold(g.Type, "bearer") {
		return registration{}, denied
	}
	return registration{id, identity.Subject}, nil
}

// Credentials live only in this process. Do not copy them into the pairing
// request, browser storage, console, profile or the dashboard database.
func signIn(host string, previous registration) (grant, registration, error) {
	var g grant
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		return g, registration{}, denied
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	a := attempt{host, rand.Text(), rand.Text(), rand.Text() + rand.Text(), "http://" + l.Addr().String() + "/auth/callback", previous}
	result := make(chan url.Values, 1)
	srv := &http.Server{ReadHeaderTimeout: 4 * time.Second, MaxHeaderBytes: 16384, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		q, err := url.ParseQuery(r.URL.RawQuery)
		if r.Host != l.Addr().String() || r.Method != "GET" || r.URL.Path != "/auth/callback" || err != nil || len(q["state"]) != 1 || q.Get("state") != a.state {
			w.WriteHeader(403)
			return
		}
		form, _ := a.callback(q)
		fmt.Fprint(w, "L.U.K.A.S. - Bitte im Verbindungsfenster fortfahren. You may close this tab.")
		select {
		case result <- form:
		default:
		}
	})}
	go srv.Serve(l)
	defer srv.Close()
	if openBrowser(a.authorize()) != nil {
		return g, registration{}, denied
	}
	select {
	case <-ctx.Done():
		return g, registration{}, denied
	case form := <-result:
		if form == nil {
			return g, registration{}, denied
		}
		res, err := client.PostForm(issuer+"/api/accounts/oauth/token", form)
		if err != nil {
			return g, registration{}, denied
		}
		defer res.Body.Close()
		if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&g) != nil {
			return g, registration{}, denied
		}
		keys := oidc.NewRemoteKeySet(oidc.ClientContext(ctx, client), issuer+"/.well-known/jwks.json")
		reg, err := a.verify(ctx, g, form.Get("client_id"), keys)
		if err != nil {
			return grant{}, registration{}, denied
		}
		return g, reg, nil
	}
}
func revoke(g grant, id string) {
	if g.Refresh == "" {
		return
	}
	for i := 0; i < 2; i++ {
		res, e := client.PostForm(issuer+"/api/accounts/oauth/revoke", url.Values{"token": {g.Refresh}, "client_id": {id}, "token_type_hint": {"refresh_token"}})
		if e == nil {
			res.Body.Close()
			if res.StatusCode == 200 {
				return
			}
			if res.StatusCode < 500 {
				break
			}
		}
		time.Sleep(time.Second)
	}
	fmt.Println("Abmeldung nicht bestätigt. Bitte ChatGPT-Einstellungen prüfen. / Revocation unconfirmed.")
}
