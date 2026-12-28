// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"crypto/rand"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var imageName = syscall.NewLazyDLL("kernel32.dll").NewProc("QueryFullProcessImageNameW")

func isNotepad(pid uint32) bool {
	h, e := syscall.OpenProcess(0x1000, false, pid)
	if e != nil {
		return false
	}
	defer syscall.CloseHandle(h)
	name := make([]uint16, 1024)
	n := uint32(len(name))
	ok, _, _ := imageName.Call(uintptr(h), 0, uintptr(unsafe.Pointer(&name[0])), uintptr(unsafe.Pointer(&n)))
	return ok != 0 && strings.EqualFold(filepath.Base(syscall.UTF16ToString(name)), "notepad.exe")
}

// EnumWindows callbacks run synchronously. Access is serialized by busy.
var editors []target
var editorVisitor = syscall.NewCallback(func(h, _ uintptr) uintptr {
	if call("IsWindowVisible", h) == 0 || call("GetWindow", h, 4) != 0 {
		return 1
	}
	pid := windowPID(h)
	if !isNotepad(pid) {
		return 1
	}
	title := make([]uint16, 256)
	call("GetWindowTextW", h, uintptr(unsafe.Pointer(&title[0])), 256)
	editors = append(editors, target{h, pid, syscall.UTF16ToString(title), time.Now().Add(2 * time.Minute)})
	return 1
})

func editorWindows() []target {
	editors = nil
	call("EnumWindows", editorVisitor, 0)
	return editors
}

func focusEditor(w target) string {
	if !w.valid() || !isNotepad(w.pid) {
		return "Editor nicht mehr verfügbar. Fenster aktualisieren."
	}
	chosen = w
	if windowAction(w, "focus") == "Fensterzustand bestätigt." {
		return "Editor ist im Vordergrund."
	}
	return "Editor erkannt. Windows hat den Fokus nicht bestätigt. Tippe auf das Editor-Symbol in der Taskleiste."
}

func openEditor(name string, launchNew bool) string {
	before := editorWindows()
	if name == "" {
		if len(before) == 1 {
			return focusEditor(before[0])
		}
		if len(before) > 1 {
			if chosen.valid() && isNotepad(chosen.pid) {
				return focusEditor(chosen)
			}
			return "Mehrere Editorfenster. Bitte unter Fenster das Ziel auswählen."
		}
		if !launchNew {
			return "Kein Editorfenster gefunden. Sage „Öffne den Editor“."
		}
	}
	p := filepath.Join(os.Getenv("SystemRoot"), "System32", "notepad.exe")
	if !filepath.IsAbs(p) {
		return "Windows-Verzeichnis nicht verfügbar."
	}
	args := []string{}
	if name != "" {
		args = append(args, filepath.Join(workspace.Name(), name))
	}
	cmd := exec.Command(p, args...)
	if cmd.Start() != nil {
		return "Start des Editors blockiert."
	}
	go cmd.Wait()
	// Packaged Notepad can reuse a different process and open a tab.
	for i := 0; i < 32; i++ {
		time.Sleep(100 * time.Millisecond)
		windows := editorWindows()
		if name == "" && len(windows) == 1 {
			return focusEditor(windows[0])
		}
		if name != "" {
			for _, w := range windows {
				if strings.Contains(w.title, strings.TrimSuffix(name, ".txt")) {
					return focusEditor(w)
				}
			}
		}
	}
	return "Start angefordert. Editorfenster nicht bestätigt. Bitte Taskleiste prüfen."
}
func saveDraft(root *os.Root, text string) result {
	if strings.TrimSpace(text) == "" {
		return blocked()
	}
	name := "Lukas-" + rand.Text()[:12] + ".txt"
	v := fileAction(root, request{Op: "create", Name: name, Text: text})
	if v.Message != "Datei geprüft · "+name {
		return v
	}
	return result{Mode: "saved", Message: name + " gespeichert und geprüft. " + openEditor(name, true)}
}
