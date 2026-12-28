// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"
)

const maxNote = 32 * 1024

type request struct{ Cmd, Base, Code, Op, Name, To, Text, Window string }
type entry struct {
	Name   string
	Folder bool
}
type result struct {
	Mode    string
	Message string
	Items   []entry
	Content string
	Windows []windowInfo
}
type windowInfo struct{ ID, Title string }

func nameOK(s string) bool {
	if s == "" || len(s) > 96 || strings.TrimSpace(s) != s || strings.HasSuffix(s, ".") || strings.HasPrefix(s, ".") || !filepath.IsLocal(s) {
		return false
	}
	for _, r := range s {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && !strings.ContainsRune(" _-().", r) {
			return false
		}
	}
	stem, _, _ := strings.Cut(strings.ToUpper(s), ".")
	switch stem {
	case "NUL", "CON", "PRN", "AUX":
		return false
	}
	if len(stem) == 4 && (strings.HasPrefix(stem, "COM") || strings.HasPrefix(stem, "LPT")) && stem[3] >= '0' && stem[3] <= '9' {
		return false
	}
	return true
}
func blocked() result {
	return result{Message: "Nicht möglich. Nur neue Namen, lokale Ordner und kleine .txt-Dateien im Arbeitsordner."}
}
func safeDir(root *os.Root, name string) bool {
	info, e := root.Lstat(name)
	return e == nil && info.IsDir() && info.Mode()&os.ModeSymlink == 0
}
func notePath(root *os.Root, name string) bool {
	parts := strings.Split(name, "/")
	if len(parts) > 2 || (len(parts) == 2 && (!nameOK(parts[0]) || !safeDir(root, parts[0]))) {
		return false
	}
	return nameOK(parts[len(parts)-1]) && strings.EqualFold(filepath.Ext(name), ".txt")
}
func readNote(root *os.Root, name string) (string, bool) {
	if !notePath(root, name) {
		return "", false
	}
	info, err := root.Lstat(name)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxNote {
		return "", false
	}
	f, err := root.Open(name)
	if err != nil {
		return "", false
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) || !opened.Mode().IsRegular() {
		return "", false
	}
	b, err := io.ReadAll(io.LimitReader(f, maxNote+1))
	return string(b), err == nil && len(b) <= maxNote && utf8.Valid(b) && !strings.ContainsRune(string(b), 0)
}
func fileAction(root *os.Root, v request) result {
	switch v.Op {
	case "list":
		dir := "."
		if v.Name != "" {
			if !nameOK(v.Name) || !safeDir(root, v.Name) {
				return blocked()
			}
			dir = v.Name
		}
		f, err := root.Open(dir)
		if err != nil {
			return blocked()
		}
		defer f.Close()
		entries, err := f.ReadDir(501)
		if (err != nil && err != io.EOF) || len(entries) > 500 {
			return result{Message: "Ordner nicht lesbar oder mehr als 500 Einträge."}
		}
		items := []entry{}
		for _, item := range entries {
			name := item.Name()
			if !nameOK(name) || item.Type()&os.ModeSymlink != 0 {
				continue
			}
			if item.IsDir() && dir == "." {
				items = append(items, entry{name, true})
			}
			if item.Type().IsRegular() && strings.EqualFold(filepath.Ext(name), ".txt") {
				items = append(items, entry{name, false})
			}
		}
		return result{Items: items, Message: fmt.Sprintf("%d Einträge im Arbeitsordner", len(items))}
	case "mkdir":
		if !nameOK(v.Name) || root.Mkdir(v.Name, 0700) != nil || !safeDir(root, v.Name) {
			return blocked()
		}
		return result{Message: "Ordner angelegt und geprüft."}
	case "read":
		text, ok := readNote(root, v.Name)
		if !ok {
			return blocked()
		}
		return result{Message: "Lokal gelesen.", Content: text}
	case "copy", "create", "rename":
		name, text := v.Name, v.Text
		if v.Op != "create" {
			var ok bool
			text, ok = readNote(root, v.Name)
			if !ok {
				return blocked()
			}
			name = v.To
		}
		if !notePath(root, name) || len(text) > maxNote || !utf8.ValidString(text) || strings.ContainsRune(text, 0) {
			return blocked()
		}
		if v.Op == "rename" {
			// A hard link is exclusive. Never replace the destination. Remove the old
			// directory entry only while both names still designate the same file.
			if root.Link(v.Name, name) != nil {
				return blocked()
			}
			src, err := root.Lstat(v.Name)
			dst, err2 := root.Lstat(name)
			if err != nil || err2 != nil || !src.Mode().IsRegular() || !os.SameFile(src, dst) || root.Remove(v.Name) != nil {
				return result{Message: "Umbenennung unvollständig. Bitte beide Namen prüfen."}
			}
		} else {
			f, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				return blocked()
			}
			_, e := io.WriteString(f, text)
			syncErr := f.Sync()
			closeErr := f.Close()
			if e != nil || syncErr != nil || closeErr != nil {
				return result{Message: "Speichern unklar. Datei im Arbeitsordner prüfen."}
			}
		}
		if saved, ok := readNote(root, name); !ok || saved != text {
			return result{Message: "Inhalt nicht bestätigt. Bitte prüfen."}
		}
		return result{Message: "Datei geprüft · " + name}
	}
	return blocked()
}
