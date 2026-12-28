// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"crypto/rand"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

var progress atomic.Value

func phase(s string) { progress.Store(s) }
func packageRun(g packageGoal) string {
	if workspace == nil {
		return "Arbeitsordner nicht verfügbar."
	}
	dir := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(dir) {
		return "WinGet nicht gefunden."
	}
	winget := filepath.Join(dir, "Microsoft", "WindowsApps", "winget.exe")
	run := func(seconds int, args ...string) (string, bool) {
		ctx, cancel := context.WithTimeout(context.Background(), time.Duration(seconds)*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, winget, args...)
		out, err := cmd.CombinedOutput()
		return string(out), err == nil
	}
	if _, ok := run(8, "--version"); !ok {
		return "WinGet fehlt. Bitte den Windows App-Installer prüfen."
	}
	phase("Suche im WinGet-Katalog · " + g.name)
	// Speech casing is unreliable. Resolve case-insensitively and
	// require an exact name or ID before binding the final WinGet command.
	show, ok := run(35, "show", "--name", g.name, "--source", "winget", "--disable-interactivity")
	id, version, found := matchPackage(show, g.name)
	if !ok || !found {
		query := g.name
		if rows, success := run(25, "search", "--name", g.name, "--source", "winget", "--disable-interactivity"); success {
			if resolved := lookupName(rows, g.name); resolved != "" {
				query = resolved
			}
		}
		show, ok = run(30, "show", "--id", query, "--source", "winget", "--disable-interactivity")
		id, version, found = matchPackage(show, query)
	}
	if !ok || !found {
		return "Kein eindeutiges Paket mit Version bestätigt. Bitte genauen Programmnamen oder WinGet-ID angeben und Quelle prüfen."
	}
	if g.browser {
		phase("Öffne den Paketeintrag · " + id)
		link := "https://github.com/microsoft/winget-pkgs/tree/master/manifests/" + strings.ToLower(id[:1]) + "/" + strings.ReplaceAll(id, ".", "/") + "/" + version
		exe := filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe")
		if !filepath.IsAbs(exe) {
			return "Windows-Verzeichnis nicht verfügbar."
		}
		c := exec.Command(exe, "url.dll,FileProtocolHandler", link)
		if c.Start() != nil {
			return "Browser konnte nicht gestartet werden."
		}
		go c.Wait()
	}
	label := id + " · " + version
	if g.install {
		phase("Windows-Freigabe · " + label)
		if !consent("Genau dieses Paket jetzt installieren?\n\n" + label + "\nQuelle: WinGet\n\nDie Installation kann das System ändern und weitere Windows-Bestätigungen benötigen.") {
			return "Installation abgelehnt."
		}
		phase("Installiere · " + label)
		if _, ok := run(300, g.binding(id, version, "")...); !ok {
			return "Installation nicht bestätigt. Bitte Windows prüfen. Kein automatischer Neuversuch."
		}
		if _, ok := run(30, "list", "--id", id, "--exact", "--source", "winget", "--disable-interactivity"); !ok {
			return "Installation gemeldet, aber noch nicht in der Programmliste bestätigt."
		}
		return "WinGet meldet Erfolg. Programmliste bestätigt " + id + "."
	}
	folder := "Download-" + rand.Text()[:12]
	if workspace.Mkdir(folder, 0700) != nil || !safeDir(workspace, folder) {
		return "Downloadordner nicht verfügbar."
	}
	out := filepath.Join(workspace.Name(), folder)
	phase("Lade herunter · " + label)
	if _, ok := run(300, g.binding(id, version, out)...); !ok {
		return "WinGet hat den Download nicht bestätigt. Ordner prüfen: " + out
	}
	sub, e := workspace.OpenRoot(folder)
	if e != nil {
		return "Downloadordner nicht mehr verfügbar."
	}
	defer sub.Close()
	f, e := sub.Open(".")
	if e != nil {
		return "Ordner kann nicht geprüft werden."
	}
	defer f.Close()
	items, e := f.ReadDir(-1)
	if e == nil {
		for _, item := range items {
			switch strings.ToLower(filepath.Ext(item.Name())) {
			case ".msi", ".exe", ".zip", ".msix", ".msixbundle", ".appx", ".appxbundle":
				if info, err := sub.Lstat(item.Name()); err == nil && info.Mode().IsRegular() && info.Size() > 0 {
					return "Download bestätigt · " + label + " · " + filepath.Join(out, item.Name()) + " · nicht installiert."
				}
			}
		}
	}
	return "Keine vollständige Programmdatei bestätigt. Bitte prüfen: " + out
}
