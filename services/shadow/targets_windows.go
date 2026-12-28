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

type target struct {
	hwnd    uintptr
	pid     uint32
	title   string
	expires time.Time
}

var targets = map[string]target{}
var chosen target
var listing []windowInfo

// Only invoked under busy. One process-wide callback avoids leaking a Windows
// callback slot on every refresh. Titles never enter the phone relay.
var visitor = syscall.NewCallback(func(h, _ uintptr) uintptr {
	if len(listing) >= 100 {
		return 0
	}
	if call("IsWindowVisible", h) == 0 || call("GetWindow", h, 4) != 0 {
		return 1
	}
	title := make([]uint16, 256)
	if call("GetWindowTextW", h, uintptr(unsafe.Pointer(&title[0])), 256) == 0 {
		return 1
	}
	label := strings.TrimSpace(syscall.UTF16ToString(title))
	if label == "" || label == "Program Manager" {
		return 1
	}
	pid := windowPID(h)
	if pid == 0 || pid == uint32(os.Getpid()) {
		return 1
	}
	id := rand.Text()
	targets[id] = target{h, pid, label, time.Now().Add(2 * time.Minute)}
	listing = append(listing, windowInfo{id, label})
	return 1
})

func windowPID(h uintptr) uint32 {
	var pid uint32
	call("GetWindowThreadProcessId", h, uintptr(unsafe.Pointer(&pid)))
	return pid
}
func (w target) valid() bool {
	return w.hwnd != 0 && time.Now().Before(w.expires) && call("IsWindowVisible", w.hwnd) != 0 && windowPID(w.hwnd) == w.pid
}
func listWindows() result {
	targets = map[string]target{}
	chosen = target{}
	listing = []windowInfo{}
	call("EnumWindows", visitor, 0)
	return result{Windows: listing, Message: "Zielfenster wählen. Die Auswahl gilt zwei Minuten."}
}
func windowAction(w target, op string) string {
	if !w.valid() {
		return "Bitte Fenster aktualisieren und Ziel auswählen."
	}
	h := w.hwnd
	if op == "select" {
		chosen = w
		return "Zielfenster gewählt."
	}
	if op == "focus" {
		if !reveal(w) {
			return "Fenster erkannt, aber noch nicht im Vordergrund."
		}
	} else if show := map[string]uintptr{"minimize": 6, "maximize": 3, "restore": 9}[op]; show != 0 {
		call("ShowWindowAsync", h, show)
	} else {
		return "Unbekannte Fensteraktion."
	}
	for i := 0; i < 12; i++ {
		if !w.valid() {
			break
		}
		minimized := call("IsIconic", h) != 0
		maximized := call("IsZoomed", h) != 0
		if (op == "focus" && call("GetForegroundWindow") == h && !minimized) || (op == "minimize" && minimized) || (op == "maximize" && maximized && !minimized) || (op == "restore" && !minimized && !maximized) {
			chosen = w
			if !minimized {
				if _, ok := visibleRect(h); !ok {
					break
				}
				if op == "focus" {
					markWindow(h)
					if !w.valid() || call("GetForegroundWindow") != h {
						break
					}
				}
			}
			return "Fensterzustand bestätigt."
		}
		time.Sleep(40 * time.Millisecond)
	}
	return "Fensterzustand nicht bestätigt. Bitte direkt am PC prüfen."
}

func launch(app string) string {
	if app == "notepad" {
		return openEditor("", true)
	}
	system := os.Getenv("SystemRoot")
	var paths []string
	switch app {
	case "calc", "mspaint", "charmap", "magnify", "osk":
		paths = []string{filepath.Join(system, "System32", app+".exe")}
	case "explorer", "workspace":
		paths = []string{filepath.Join(system, "explorer.exe")}
	case "edge", "chrome", "word", "excel", "powerpoint", "firefox":
		rel := map[string]string{"edge": "Microsoft/Edge/Application/msedge.exe", "chrome": "Google/Chrome/Application/chrome.exe", "firefox": "Mozilla Firefox/firefox.exe", "word": "Microsoft Office/root/Office16/WINWORD.EXE", "excel": "Microsoft Office/root/Office16/EXCEL.EXE", "powerpoint": "Microsoft Office/root/Office16/POWERPNT.EXE"}[app]
		for _, env := range []string{"ProgramFiles", "ProgramFiles(x86)"} {
			if root := os.Getenv(env); filepath.IsAbs(root) {
				paths = append(paths, filepath.Join(root, rel))
			}
		}
	default:
		return "Dieses Programm ist nicht freigegeben."
	}
	var args []string
	if app == "workspace" {
		if workspace == nil {
			return "Arbeitsordner nicht verfügbar."
		}
		args = []string{workspace.Name()}
	}
	for _, p := range paths {
		if !filepath.IsAbs(p) {
			continue
		}
		cmd := exec.Command(p, args...)
		if cmd.Start() == nil {
			pid := uint32(cmd.Process.Pid)
			go cmd.Wait()
			if app != "workspace" {
				for i := 0; i < 12; i++ {
					time.Sleep(65 * time.Millisecond)
					if w := windowForProcess(pid); w.valid() {
						return windowAction(w, "focus")
					}
				}
			}
			return "Start angefordert. Vordergrund nicht bestätigt. Bitte Fenster aktualisieren."
		}
	}
	return "Nicht installiert oder Start blockiert."
}

// A fresh executable may hand off to another process. Never guess by title.
var launchPID uint32
var launchTarget target
var processVisitor = syscall.NewCallback(func(h, _ uintptr) uintptr {
	if windowPID(h) != launchPID || call("IsWindowVisible", h) == 0 || call("GetWindow", h, 4) != 0 {
		return 1
	}
	title := make([]uint16, 256)
	if call("GetWindowTextW", h, uintptr(unsafe.Pointer(&title[0])), 256) == 0 {
		return 1
	}
	launchTarget = target{h, launchPID, syscall.UTF16ToString(title), time.Now().Add(2 * time.Minute)}
	return 0
})

func windowForProcess(pid uint32) target {
	launchPID = pid
	launchTarget = target{}
	call("EnumWindows", processVisitor, 0)
	return launchTarget
}
