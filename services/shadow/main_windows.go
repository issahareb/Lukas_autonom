// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"
)

var u = syscall.NewLazyDLL("user32.dll")

//go:uintptrescapes
func call(n string, a ...uintptr) uintptr { r, _, _ := u.NewProc(n).Call(a...); return r }
func consent(s string) bool {
	msg, _ := syscall.UTF16PtrFromString(s)
	title, _ := syscall.UTF16PtrFromString("L.U.K.A.S. Desktop")
	return call("MessageBoxW", 0, uintptr(unsafe.Pointer(msg)), uintptr(unsafe.Pointer(title)), 0x40124) == 6
}

type input struct {
	Kind      uint32
	Pad       uint32
	Key, Scan uint16
	Flags     uint32
	Rest      [24]byte
}

func press(keys []uint16, unicode bool) bool {
	var list []input
	for _, k := range keys {
		v := input{Kind: 1, Key: k}
		if unicode {
			v.Key = 0
			v.Scan = k
			v.Flags = 4
		}
		list = append(list, v)
	}
	for i := len(keys) - 1; i >= 0; i-- {
		v := list[i]
		v.Flags |= 2
		list = append(list, v)
	}
	return call("SendInput", uintptr(len(list)), uintptr(unsafe.Pointer(&list[0])), 40) == uintptr(len(list))
}
func stopKey(ready chan<- bool) {
	runtime.LockOSThread()
	if call("RegisterHotKey", 0, 1, 3, 0x77) == 0 {
		fmt.Println("Strg+Alt+F8 belegt. Abbruch.")
		time.Sleep(5 * time.Second)
		os.Exit(1)
	}
	ready <- true
	var msg [64]byte
	call("GetMessageW", uintptr(unsafe.Pointer(&msg)), 0, 0x312, 0x312)
	os.Exit(0)
}
func perform(a action) string {
	switch a.kind {
	case "stop":
		os.Exit(0)
	case "download", "install":
		if g, ok := softwareGoal(a.text); ok && g.install == (a.kind == "install") {
			return packageRun(g)
		}
		return "Paketauftrag unklar."
	case "editor":
		return openEditor("", false)
	case "open":
		return launch(a.text)
	case "window":
		return windowAction(chosen, a.text)
	case "find":
		if !press([]uint16{91, 83}, false) {
			return "Suche blockiert"
		}
		time.Sleep(450 * time.Millisecond)
		name := make([]uint16, 256)
		call("GetClassNameW", call("GetForegroundWindow"), uintptr(unsafe.Pointer(&name[0])), 256)
		if !strings.Contains(strings.ToLower(syscall.UTF16ToString(name)), "corewindow") {
			return "Suchfenster nicht erkannt. Bitte selbst suchen."
		}
		fallthrough
	case "type":
		w := call("GetForegroundWindow")
		if w == 0 {
			return "Kein Fenster"
		}
		for _, c := range utf16.Encode([]rune(a.text)) {
			if call("GetForegroundWindow") != w || !press([]uint16{c}, true) {
				return "Eingabe unterbrochen"
			}
		}
	case "keys":
		if !press(a.keys, false) {
			return "Tasten blockiert"
		}
	case "move":
		var p [2]int32
		if call("GetCursorPos", uintptr(unsafe.Pointer(&p))) == 0 || call("SetCursorPos", uintptr(int(p[0])+a.x), uintptr(int(p[1])+a.y)) == 0 {
			return "Maus blockiert"
		}
	case "wheel":
		call("mouse_event", 2048, 0, 0, uintptr(a.y), 0)
	case "click":
		for i := 0; i < a.x; i++ {
			call("mouse_event", uintptr(a.y), 0, 0, 0, 0)
			call("mouse_event", uintptr(a.y*2), 0, 0, 0, 0)
		}
	default:
		return "Unbekannter Befehl"
	}
	return "An Windows übergeben"
}

var workspace *os.Root

func main() {
	call("SetProcessDPIAware")
	ready := make(chan bool)
	go stopKey(ready)
	<-ready
	if home, err := os.UserHomeDir(); err == nil && filepath.IsAbs(home) {
		if root, err := os.OpenRoot(home); err == nil {
			const name = "Lukas Workspace"
			if err := root.Mkdir(name, 0700); (err == nil || os.IsExist(err)) && safeDir(root, name) {
				workspace, _ = root.OpenRoot(name)
			}
			root.Close()
		}
	}
	serve()
}
