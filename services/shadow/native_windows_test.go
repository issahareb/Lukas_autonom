// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"runtime"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

// Exercise the actual Windows API, targeting only a window created by this
// test process. No desktop enumeration, keyboard, mouse, microphone or relay.
func TestNativeWindowLifecycle(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	cls, _ := syscall.UTF16PtrFromString("STATIC")
	title, _ := syscall.UTF16PtrFromString("LUKAS local window fixture")
	const visibleOverlapped = 0x10cf0000
	h := call("CreateWindowExW", 0, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(title)), visibleOverlapped, 50, 50, 320, 180, 0, 0, 0, 0)
	if h == 0 {
		t.Fatal("native fixture unavailable")
	}
	defer call("DestroyWindow", h)
	defer func() { chosen = target{} }()
	w := target{h, windowPID(h), "fixture", time.Now().Add(time.Minute)}
	if w.pid == 0 || !w.valid() {
		t.Fatal("cannot identify fixture")
	}
	if windowAction(w, "select") != "Zielfenster gewählt." || chosen != w {
		t.Fatal("selection")
	}
	for _, op := range []string{"maximize", "restore", "minimize", "restore"} {
		result := make(chan string, 1)
		go func() { result <- windowAction(w, op) }()
		// Deliver ShowWindowAsync on the fixture's owner thread.
		var msg [64]byte
	waiting:
		for {
			select {
			case got := <-result:
				if got != "Fensterzustand bestätigt." {
					t.Fatalf("%s: %s", op, got)
				}
				break waiting
			default:
				for call("PeekMessageW", uintptr(unsafe.Pointer(&msg)), h, 0, 0, 1) != 0 {
					call("DispatchMessageW", uintptr(unsafe.Pointer(&msg)))
				}
				time.Sleep(time.Millisecond)
			}
		}
	}
	wrong := w
	wrong.pid++
	expired := w
	expired.expires = time.Now().Add(-time.Second)
	for _, stale := range []target{wrong, expired, {}} {
		if stale.valid() || windowAction(stale, "maximize") != "Bitte Fenster aktualisieren und Ziel auswählen." {
			t.Fatal("accepted invalid target")
		}
	}
	if call("IsZoomed", h) != 0 || call("IsIconic", h) != 0 {
		t.Fatal("unexpected state")
	}
}

func TestLocalLock(t *testing.T) {
	armedUntil = time.Now().Add(time.Minute)
	localAction(request{Op: "lock"})
	if !armedUntil.IsZero() {
		t.Fatal("did not disarm")
	}
	if launch("unlisted") != "Dieses Programm ist nicht freigegeben." {
		t.Fatal("unknown application accepted")
	}
}

func TestWindowsPreviewHasNoSideEffects(t *testing.T) {
	// Hold the dispatcher lock. Preview must be independent of native actions.
	busy.Lock()
	defer busy.Unlock()
	if localAction(request{Op: "preview", Cmd: "Kannst du mir den Editor öffnen?"}).Mode != "open" {
		t.Fatal("preview")
	}
	if localAction(request{Op: "preview", Cmd: "Lukas, schreibe mir ein Gedicht in den Editor."}).Mode != "compose" {
		t.Fatal("draft")
	}
	if localAction(request{Op: "preview", Cmd: "Stopp"}).Mode != "stop" {
		t.Fatal("rehearsal")
	}
	if isNotepad(0) || focusEditor(target{}) == "Editor ist im Vordergrund." {
		t.Fatal("unverified editor")
	}
}

func TestLimeWindow(t *testing.T) {
	var p, q point
	call("GetCursorPos", uintptr(unsafe.Pointer(&p)))
	if !glide(point{120, 120}) || !hasMarker {
		t.Fatal("no layered pointer")
	}
	call("GetCursorPos", uintptr(unsafe.Pointer(&q)))
	if p != q {
		t.Fatal("user pointer moved")
	}
	if _, ok := visibleRect(0); ok {
		t.Fatal("missing window treated as visible")
	}
}
