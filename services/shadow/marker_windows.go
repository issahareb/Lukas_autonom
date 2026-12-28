// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"math"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

type point struct{ X, Y int32 }
type rect struct{ L, T, R, B int32 }

var gdi = syscall.NewLazyDLL("gdi32.dll")
var dwm = syscall.NewLazyDLL("dwmapi.dll").NewProc("DwmGetWindowAttribute")
var markerAt point
var hasMarker bool

const side = 64

// Premultiplied BGRA, with a bright lime edge over a dark pointer.
func pointerImage() [side * side]uint32 {
	var pixels [side * side]uint32
	shape := []point{{17, 13}, {18, 47}, {25, 40}, {31, 52}, {38, 48}, {31, 36}, {42, 35}}
	for y := 0; y < side; y++ {
		for x := 0; x < side; x++ {
			fx, fy := float64(x), float64(y)
			d := 1e6
			inside := false
			for i, p := range shape {
				q := shape[(i+1)%len(shape)]
				dx, dy := float64(q.X-p.X), float64(q.Y-p.Y)
				a, b := fx-float64(p.X), fy-float64(p.Y)
				t := math.Max(0, math.Min(1, (a*dx+b*dy)/(dx*dx+dy*dy)))
				d = math.Min(d, math.Hypot(a-t*dx, b-t*dy))
				if (float64(p.Y) > fy) != (float64(q.Y) > fy) && a < b*dx/dy {
					inside = !inside
				}
			}
			alpha := uint32(190 * math.Exp(-d*d/55))
			c := alpha<<24 | (alpha*173/255)<<16 | alpha<<8 | alpha*24/255
			if inside {
				c = 0xff162005
			}
			if d < 1.6 {
				c = 0xffc4ff24
			}
			pixels[y*side+x] = c
		}
	}
	return pixels
}

var sprite = pointerImage()

// One short-lived, click-through layered window. It never takes foreground
// or changes the system pointer. The dispatcher serializes animations.
func glide(to point) bool {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	cls, _ := syscall.UTF16PtrFromString("STATIC")
	const ex = 0x08000000 | 0x80000 | 0x80 | 0x20 | 0x8
	h := call("CreateWindowExW", ex, uintptr(unsafe.Pointer(cls)), 0, 0x80000000, 0, 0, side, side, 0, 0, 0, 0)
	if h == 0 {
		return false
	}
	defer call("DestroyWindow", h)
	dc, _, _ := gdi.NewProc("CreateCompatibleDC").Call(0)
	if dc == 0 {
		return false
	}
	defer gdi.NewProc("DeleteDC").Call(dc)
	// BITMAPINFOHEADER for a top-down 32-bit DIB.
	info := [11]int32{40, side, -side, 32<<16 | 1}
	var bits unsafe.Pointer
	bm, _, _ := gdi.NewProc("CreateDIBSection").Call(dc, uintptr(unsafe.Pointer(&info)), 0, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if bm == 0 || bits == nil {
		return false
	}
	defer gdi.NewProc("DeleteObject").Call(bm)
	copy(unsafe.Slice((*uint32)(bits), len(sprite)), sprite[:])
	old, _, _ := gdi.NewProc("SelectObject").Call(dc, bm)
	defer gdi.NewProc("SelectObject").Call(dc, old)
	from := markerAt
	if !hasMarker {
		call("GetCursorPos", uintptr(unsafe.Pointer(&from)))
	}
	size, zero := point{side, side}, point{}
	blend := uint32(0x01ff0000)
	start := time.Now()
	for {
		a := math.Min(1, time.Since(start).Seconds()/0.34)
		k := a * a * (3 - 2*a)
		pos := point{from.X + int32(float64(to.X-from.X)*k) - 17, from.Y + int32(float64(to.Y-from.Y)*k) - 13}
		if call("UpdateLayeredWindow", h, 0, uintptr(unsafe.Pointer(&pos)), uintptr(unsafe.Pointer(&size)), dc, uintptr(unsafe.Pointer(&zero)), 0, uintptr(unsafe.Pointer(&blend)), 2) == 0 {
			return false
		}
		call("ShowWindow", h, 8)
		if a >= 1 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	markerAt = to
	hasMarker = true
	time.Sleep(175 * time.Millisecond)
	return true
}
func visibleRect(h uintptr) (rect, bool) {
	var r rect
	var hidden uint32
	dwm.Call(h, 14, uintptr(unsafe.Pointer(&hidden)), 4)
	if hidden != 0 || call("IsWindowVisible", h) == 0 || call("IsIconic", h) != 0 || call("GetWindowRect", h, uintptr(unsafe.Pointer(&r))) == 0 || r.R-r.L < 16 || r.B-r.T < 16 {
		return rect{}, false
	}
	return r, call("MonitorFromWindow", h, 0) != 0
}
func markWindow(h uintptr) {
	if r, ok := visibleRect(h); ok {
		glide(point{r.L + (r.R-r.L)/2, r.T + min(28, (r.B-r.T)/2)})
	}
}
func reveal(w target) bool {
	if !w.valid() {
		return false
	}
	h := w.hwnd
	if call("IsIconic", h) != 0 {
		call("ShowWindowAsync", h, 9)
		for n := 0; n < 16 && call("IsIconic", h) != 0; n++ {
			time.Sleep(20 * time.Millisecond)
		}
	}
	if !w.valid() {
		return false
	}
	// A reconnected Shadow session can have a smaller monitor than the last one.
	if call("MonitorFromWindow", h, 0) == 0 {
		call("SetWindowPos", h, 0, 30, 30, 0, 0, 0x4011)
	}
	call("SetWindowPos", h, 0, 0, 0, 0, 0, 0x4043)
	call("SetForegroundWindow", h)
	for n := 0; n < 18; n++ {
		if !w.valid() {
			return false
		}
		if _, ok := visibleRect(h); ok && call("GetForegroundWindow") == h {
			return true
		}
		if n == 6 {
			call("BringWindowToTop", h)
			call("SetForegroundWindow", h)
		}
		time.Sleep(27 * time.Millisecond)
	}
	return false
}
