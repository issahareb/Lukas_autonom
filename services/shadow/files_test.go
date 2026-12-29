// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWorkspace(t *testing.T) {
	dir := t.TempDir()
	r, e := os.OpenRoot(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer r.Close()
	do := func(op, name, to, text string) result {
		return fileAction(r, request{Op: op, Name: name, To: to, Text: text})
	}
	reject := func(op, name, to, text string) {
		if do(op, name, to, text).Message != blocked().Message {
			t.Fatalf("expected rejection %s %s", op, name)
		}
	}
	for _, s := range []string{"../test.txt", "/abc.txt", "NUL.txt", "COM1.txt", "abc:alt.txt", "A.exe", "\\share\\a.txt", "a/../b.txt", "name.txt.", "x\u202etxt.txt", "../a/b.txt", "C:/a.txt"} {
		reject("create", s, "", "hi")
	}
	reject("create", "huge.txt", "", strings.Repeat("x", maxNote+1))
	do("mkdir", "Notizen", "", "")
	do("create", "Test.txt", "", "München ☀")
	reject("create", "Test.txt", "", "overwrite")
	do("copy", "Test.txt", "Notizen/Kopie.txt", "")
	reject("rename", "Test.txt", "Notizen/Kopie.txt", "")
	do("rename", "Test.txt", "Brief.txt", "")
	if do("read", "Brief.txt", "", "").Content != "München ☀" || do("read", "Notizen/Kopie.txt", "", "").Content != "München ☀" {
		t.Fatal("readback")
	}
	reject("read", "Test.txt", "", "")
	if len(do("list", "", "", "").Items) != 2 || len(do("list", "Notizen", "", "").Items) != 1 {
		t.Fatal("listing")
	}
	if os.Symlink(t.TempDir(), filepath.Join(dir, "external")) == nil {
		reject("create", "external/test.txt", "", "test")
	}
	if os.Symlink("Brief.txt", filepath.Join(dir, "link.txt")) == nil {
		reject("read", "link.txt", "", "")
	}
}
