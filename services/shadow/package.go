// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"regexp"
	"strings"
)

type packageGoal struct {
	name             string
	install, browser bool
}

var (
	browserStart = regexp.MustCompile("^(?:(?:öffne|starte) (?:bitte )?(?:den )?(?:web)?browser|mach (?:den )?browser auf) (?:und |, )?(?:dann )?")
	downloadGoal = regexp.MustCompile("^(?:lade|lad|downloade|download) (?:mir |bitte |jetzt |mal )*(.+?)(?: herunter| runter)?$")
	installGoal  = regexp.MustCompile("^installiere? (?:mir |bitte |jetzt |mal )*(.+)$")
	packageName  = regexp.MustCompile("^[a-z0-9][a-z0-9+.# -]{0,62}$")
	deniedWords  = regexp.MustCompile("(^| )(und|oder|aber|wenn|vielleicht|nicht|außer|nur|ohne|später|statt|danach|dann|nichts|außerhalb|lösche|öffne|starte|installiere|installieren|entferne|deinstalliere)( |$)")
	header       = regexp.MustCompile("(?im)^[^\\r\\n]*?\\[([a-z0-9][a-z0-9_-]*(?:\\.[a-z0-9][a-z0-9_-]*)+)\\][ \\t]*\\r?\\nVersion:?[ \\t]+([a-z0-9][a-z0-9_.+-]{0,79})[ \\t]*\\r?$")
)

func softwareGoal(s string) (packageGoal, bool) {
	t := strings.TrimSuffix(intro.ReplaceAllString(s, ""), " bitte")
	b := browserStart.ReplaceAllString(t, "")
	g := packageGoal{browser: t != b}
	if m := installGoal.FindStringSubmatch(b); m != nil {
		g.name = m[1]
		g.install = true
	} else {
		if strings.HasSuffix(b, " und installiere es") || strings.HasSuffix(b, " und installiere das programm") {
			b = strings.SplitN(b, " und installiere", 2)[0]
			g.install = true
		}
		m := downloadGoal.FindStringSubmatch(b)
		if m == nil {
			return packageGoal{}, false
		}
		g.name = m[1]
	}
	g.name = strings.TrimSpace(g.name)
	if !packageName.MatchString(g.name) || deniedWords.MatchString(g.name) || strings.Contains(g.name, "..") {
		return packageGoal{}, false
	}
	return g, true
}
func identity(show string) (string, string, bool) {
	all := header.FindAllStringSubmatch(show, 2)
	if len(all) != 1 {
		return "", "", false
	}
	return all[0][1], all[0][2], true
}
func (g packageGoal) binding(id, version string, folder string) []string {
	action := "download"
	if g.install {
		action = "install"
	}
	args := []string{action, "--id", id, "--version", version, "--exact", "--source", "winget", "--disable-interactivity"}
	if !g.install {
		args = append(args, "--download-directory", folder, "--skip-dependencies")
	}
	return args
}

func matchPackage(output, query string) (string, string, bool) {
	id, version, ok := identity(output)
	if !ok {
		return "", "", false
	}
	if strings.EqualFold(id, query) {
		return id, version, true
	}
	// WinGet localizes the leading verb. Skip spinner/progress lines.
	line := header.FindString(output)
	_, name, found := strings.Cut(strings.TrimSpace(strings.SplitN(line, "[", 2)[0]), " ")
	return id, version, found && strings.EqualFold(strings.TrimSpace(name), query)
}

// WinGet search uses a column table. Only an untruncated, exact name with
// a single ID qualifies. The subsequent show must confirm that exact ID.
var searchRow = regexp.MustCompile("(?i)^(.+?) +([a-z0-9][a-z0-9_-]*(?:\\.[a-z0-9][a-z0-9_-]*)+) +[^ ]+")

func lookupName(rows, name string) string {
	id := ""
	for _, line := range strings.Split(rows, "\n") {
		m := searchRow.FindStringSubmatch(strings.TrimSpace(line))
		if m == nil || !strings.EqualFold(strings.TrimSpace(m[1]), name) {
			continue
		}
		if id != "" && id != m[2] {
			return ""
		}
		id = m[2]
	}
	return id
}
