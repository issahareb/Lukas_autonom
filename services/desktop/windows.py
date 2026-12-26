# SPDX-License-Identifier: AGPL-3.0-only
"""Win32 adapter. Import only from a Windows process in the interactive session."""
import ctypes as C
from ctypes import wintypes as W
from dataclasses import dataclass
from pathlib import PureWindowsPath
import time

user = C.WinDLL("user32", use_last_error=True)
kernel = C.WinDLL("kernel32", use_last_error=True)


def bind(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.restype = result
    fn.argtypes = args
    return fn


class GuiInfo(C.Structure):
    _fields_ = [("cbSize", W.DWORD), ("flags", W.DWORD),
                ("active", W.HWND), ("focus", W.HWND), ("capture", W.HWND),
                ("menu", W.HWND), ("move", W.HWND), ("caret", W.HWND),
                ("rect", W.RECT)]


foreground = bind(user, "GetForegroundWindow", W.HWND)
gui_info = bind(user, "GetGUIThreadInfo", W.BOOL, W.DWORD, C.POINTER(GuiInfo))
window_class = bind(user, "GetClassNameW", C.c_int, W.HWND, W.LPWSTR, C.c_int)
window_thread = bind(user, "GetWindowThreadProcessId", W.DWORD, W.HWND, C.POINTER(W.DWORD))
is_child = bind(user, "IsChild", W.BOOL, W.HWND, W.HWND)
visible = bind(user, "IsWindowVisible", W.BOOL, W.HWND)
enabled = bind(user, "IsWindowEnabled", W.BOOL, W.HWND)
style = bind(user, "GetWindowLongW", W.LONG, W.HWND, C.c_int)
open_process = bind(kernel, "OpenProcess", W.HANDLE, W.DWORD, W.BOOL, W.DWORD)
image_name = bind(kernel, "QueryFullProcessImageNameW", W.BOOL, W.HANDLE, W.DWORD,
                  W.LPWSTR, C.POINTER(W.DWORD))
close_handle = bind(kernel, "CloseHandle", W.BOOL, W.HANDLE)
windows_dir = bind(kernel, "GetWindowsDirectoryW", W.UINT, W.LPWSTR, W.UINT)
program_files = bind(kernel, "GetEnvironmentVariableW", W.DWORD, W.LPCWSTR, W.LPWSTR, W.DWORD)
send = bind(user, "SendMessageTimeoutW", C.c_ssize_t, W.HWND, W.UINT, W.WPARAM,
            W.LPARAM, W.UINT, W.UINT, C.POINTER(C.c_size_t))
dialog = bind(user, "MessageBoxW", C.c_int, W.HWND, W.LPCWSTR, W.LPCWSTR, W.UINT)
register = bind(user, "RegisterHotKey", W.BOOL, W.HWND, C.c_int, W.UINT, W.UINT)
unregister = bind(user, "UnregisterHotKey", W.BOOL, W.HWND, C.c_int)
peek = bind(user, "PeekMessageW", W.BOOL, C.POINTER(W.MSG), W.HWND, W.UINT, W.UINT, W.UINT)


def class_name(hwnd):
    buf = C.create_unicode_buffer(256)
    if not window_class(hwnd, buf, len(buf)):
        raise C.WinError(C.get_last_error())
    return buf.value.casefold()


def notepad(pid):
    process = open_process(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not process:
        return False
    try:
        buf = C.create_unicode_buffer(32768)
        size = W.DWORD(len(buf))
        if not image_name(process, 0, buf, C.byref(size)):
            return False
        path = PureWindowsPath(buf.value)
        if not 0 < windows_dir(buf, len(buf)) < len(buf):
            return False
        root = PureWindowsPath(buf.value)
        if path in (root / "notepad.exe", root / "System32/notepad.exe",
                    root / "SysWOW64/notepad.exe"):
            return True
        if not 0 < program_files("ProgramFiles", buf, len(buf)) < len(buf):
            return False
        store = PureWindowsPath(buf.value) / "WindowsApps"
        return (path.parent.parent.parent == store
                and path.parent.parent.name.casefold().startswith("microsoft.windowsnotepad_")
                and path.parent.parent.name.casefold().endswith("__8wekyb3d8bbwe")
                and path.parent.name.casefold() == "notepad"
                and path.name.casefold() == "notepad.exe")
    finally:
        close_handle(process)


@dataclass(frozen=True)
class Target:
    window: int
    field: int
    pid: int
    thread: int


def focused_editor():
    hwnd = foreground()
    if not hwnd or class_name(hwnd) != "notepad":
        return None
    pid, child_pid = W.DWORD(), W.DWORD()
    thread = window_thread(hwnd, C.byref(pid))
    info = GuiInfo(cbSize=C.sizeof(GuiInfo))
    if (not thread or not gui_info(thread, C.byref(info)) or info.active != hwnd
            or (info.flags & ~1) or not info.focus or not is_child(hwnd, info.focus)):
        return None
    field = info.focus
    if (not window_thread(field, C.byref(child_pid)) or child_pid.value != pid.value
            or class_name(field) not in {"edit", "richeditd2dpt", "richedit50w"}
            or not visible(field) or not enabled(field) or not notepad(pid.value)):
        return None
    flags = style(field, -16)  # GWL_STYLE, multiline, neither password nor read-only
    if not flags & 0x4 or flags & (0x20 | 0x800) or foreground() != hwnd:
        return None
    return Target(hwnd, field, pid.value, thread)


def message(target, code, param=0, buf=None):
    value = C.c_size_t()
    # Abort on hang or target exit. All messages below are system messages.
    if not send(target.field, code, param, C.addressof(buf) if buf is not None else 0,
                0x2 | 0x20, 600, C.byref(value)):
        raise C.WinError(C.get_last_error())
    return value.value


def empty(target):
    return message(target, 0x000E) == 0  # WM_GETTEXTLENGTH


def insert(target, text):
    message(target, 0x00C2, 1, C.create_unicode_buffer(text))  # EM_REPLACESEL, undoable


def matches(target, text):
    units = len(text.encode("utf-16-le")) // 2
    buf = C.create_unicode_buffer(units + 2)
    return (message(target, 0x000D, len(buf), buf) == units  # WM_GETTEXT
            and buf.value == text)


def wait_for_choice(session, preview):
    # No shortcuts can accept an unseen proposal. Default button is No.
    prompt = ("Diesen Vorschlag für einen leeren Notepad-Tab freigeben?\n\n"
              + preview.text + "\n\nDanach den leeren Tab anklicken und Strg+Alt+F8 drücken."
              "\nStrg+Alt+F9 bricht ab. Zeitlimit ab Vorschlag: 45 Sekunden.")
    if dialog(None, prompt, "L.U.K.A.S. Desktop | Vorschau", 0x4 | 0x100 | 0x40000) != 6:
        return None
    if session.current() is not preview:
        return None
    # Only these two shortcuts are reserved, only during this preview.
    # No keyboard hook. Drain queued messages before reusing IDs.
    msg = W.MSG()
    hotkey = 0x0312
    while peek(C.byref(msg), None, hotkey, hotkey, 1):
        pass
    keys = []
    try:
        for index, key in [(1, 0x77), (2, 0x78)]:  # F8 / F9
            if not register(None, index, 0x4003, key):  # NOREPEAT | CTRL | ALT
                raise C.WinError(C.get_last_error())
            keys.append(index)
        print("Leeren Editor-Tab fokussieren. Strg+Alt+F8 = einmal einfügen, "
              "Strg+Alt+F9 = ablehnen.", flush=True)
        while session.current() is preview:
            if peek(C.byref(msg), None, hotkey, hotkey, 1):
                if msg.wParam == 1 and (msg.lParam >> 16) == 0x77:
                    return focused_editor()
                return None
            time.sleep(0.025)
    finally:
        for index in keys:
            unregister(None, index)
