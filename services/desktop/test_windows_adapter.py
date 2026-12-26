# SPDX-License-Identifier: AGPL-3.0-only
"""Exercise the Win32 adapter with simulated DLL responses, including on Linux."""
import ctypes as C
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

from session import Session


def load_adapter():
    spec = spec_from_file_location("test_adapter", Path(__file__).with_name("windows.py"))
    adapter = module_from_spec(spec)
    with patch.object(C, "WinDLL", side_effect=[Mock(), Mock()], create=True):
        spec.loader.exec_module(adapter)
    return adapter


class Win32Boundary(unittest.TestCase):
    def setUp(self):
        self.w = w = load_adapter()
        self.image = r"C:\Windows\System32\notepad.exe"
        self.field_class = "RichEditD2DPT"
        self.child_pid = 400
        self.session = Session()
        self.preview = self.session.propose("Demo")

        def fill(buf, text):
            buf.value = text
            return len(text)

        def thread(hwnd, pid):
            pid._obj.value = 400 if hwnd == 1 else self.child_pid
            return 25

        def info(_, output):
            output._obj.active = 1
            output._obj.focus = 2
            output._obj.flags = 1  # GUI_CARETBLINKING is normal while editing
            return True

        w.window_thread.side_effect = thread
        w.gui_info.side_effect = info
        w.window_class.side_effect = lambda h, b, _: fill(b, "Notepad" if h == 1 else self.field_class)
        w.image_name.side_effect = lambda _, flags, b, n: fill(b, self.image)
        w.windows_dir.side_effect = lambda b, _: fill(b, r"C:\Windows")
        w.program_files.side_effect = lambda _, b, n: fill(b, r"C:\Program Files")
        w.foreground.return_value = 1
        w.style.return_value = 4

    def test_classic_and_store_paths(self):
        self.assertEqual(self.w.focused_editor(), self.w.Target(1, 2, 400, 25))
        self.image = (r"C:\Program Files\WindowsApps\Microsoft.WindowsNotepad_11.0_x64__8wekyb3d8bbwe"
                      r"\Notepad\Notepad.exe")
        self.assertIsNotNone(self.w.focused_editor())
        self.assertEqual(self.w.close_handle.call_count, 2)

    def test_reject_renamed_program(self):
        self.image = r"C:\Temp\notepad.exe"
        self.assertIsNone(self.w.focused_editor())
        self.w.close_handle.assert_called_once()

    def test_password_readonly_singleline_unknown_and_foreign(self):
        for style in (4 | 0x20, 4 | 0x800, 0, 1):
            self.w.style.return_value = style
            self.assertIsNone(self.w.focused_editor())
        self.w.style.return_value = 4
        self.field_class = "Other"
        self.assertIsNone(self.w.focused_editor())
        self.field_class, self.child_pid = "Edit", 401
        self.assertIsNone(self.w.focused_editor())
        self.w.send.assert_not_called()

    def test_decline_does_not_register_shortcuts(self):
        self.w.dialog.return_value = 7
        self.assertIsNone(self.w.wait_for_choice(self.session, self.preview))
        self.w.register.assert_not_called()

    def test_hotkey_targets_current_editor_and_releases_both_keys(self):
        w = self.w
        w.dialog.return_value = 6

        def peek(ptr, *_):
            if w.peek.call_count == 1:
                return False
            ptr._obj.wParam = 1
            ptr._obj.lParam = (0x77 << 16) | 3
            return True

        w.peek.side_effect = peek
        self.assertEqual(w.wait_for_choice(self.session, self.preview), w.Target(1, 2, 400, 25))
        self.assertEqual(w.unregister.call_count, 2)

    def test_exact_native_message_sequence(self):
        w = self.w
        target = w.focused_editor()
        calls = []

        def send(field, message, param, address, flags, timeout, result):
            self.assertEqual(field, 2)
            self.assertEqual(timeout, 600)
            calls.append(message)
            if message == 0xC2:
                self.assertEqual(C.wstring_at(address), "Demo")
            if message == 0xD:
                C.cast(address, C.POINTER(C.c_wchar * param)).contents.value = "Demo"
                result._obj.value = 4
            return 1

        w.send.side_effect = send
        self.assertEqual(self.session.execute_once(self.preview, w, target), "verified")
        self.assertEqual(calls, [0xE, 0xC2, 0xD])


if __name__ == "__main__":
    unittest.main()
