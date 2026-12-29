// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"strings"
	"testing"
)

func TestSoftware(t *testing.T) {
	for s, want := range map[string]string{"Öffne den Browser und lade Blender runter": "download", "Lade mir bitte VLC herunter": "download", "Bitte installiere Blender": "install", "Installier Git.Git": "install", "Lade Blender herunter und installiere es": "install", "Installiere Blender nicht": "", "Installiere A oder B": "", "Lade Blender und starte es": "", "Lade https://example.org/a.exe herunter": "", "Installiere -x": "", "Lukas installiere Test;start": "", "Bitte öffne den Browser und lade Blender herunter": "download"} {
		if a := parse(s); a.kind != want || remoteAllowed(a) {
			t.Errorf("%q => %v want %v", s, a, want)
		}
	}
	g, ok := softwareGoal("öffne den browser und lade blender runter")
	if !ok || g.install || !g.browser || g.name != "blender" {
		t.Fatal(g)
	}
	text := "Found App [Vendor.Example]\r\nVersion: 4.5.2\r\n"
	id, v, ok := identity(text)
	if !ok || id != "Vendor.Example" || v != "4.5.2" {
		t.Fatal("no binding")
	}
	if _, _, ok := identity(text + text); ok {
		t.Fatal("ambiguous")
	}
	if _, _, ok := identity("X [Bad/../Name]\nVersion: 1"); ok {
		t.Fatal("invalid id")
	}
	args := strings.Join(g.binding(id, v, "target"), " ")
	if !strings.HasPrefix(args, "download --id Vendor.Example --version 4.5.2 --exact") || strings.Contains(args, "install") || strings.Contains(args, "ignore-security") {
		t.Fatal(args)
	}
}

func TestExactProduct(t *testing.T) {
	const found = "Gefunden App Pro [Vendor.AppPro]\r\nVersion: 1.2.3\r\n"
	for q, ok := range map[string]bool{"app pro": true, "vendor.apppro": true, "pro": false, "app": false} {
		if _, _, match := matchPackage(found, q); match != ok {
			t.Fatal(q)
		}
	}
}

func TestCatalogMatches(t *testing.T) {
	rows := "Another Program    Catalog.Another   3.0\r\nApp Pro    Vendor.Product   2.0\n"
	if lookupName(rows, "app pro") != "Vendor.Product" || lookupName(rows, "App") != "" || lookupName(rows+"App Pro   Another.Product  1.0", "App Pro") != "" {
		t.Fatal("catalog matching")
	}
}
