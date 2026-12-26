# SPDX-License-Identifier: AGPL-3.0-only
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from dataclasses import replace
from http.client import HTTPConnection
from io import StringIO
import json
import sys
import unittest
from unittest.mock import Mock, patch

from bridge import Bridge, rpc
from desktop import review
from session import Session


def fake_editor():
    editor = Mock()
    editor.focused_editor.return_value = 41
    editor.empty.return_value = True
    editor.matches.return_value = True
    editor.wait_for_choice.return_value = 41
    return editor


class Actions(unittest.TestCase):
    def setUp(self):
        self.now = 10
        self.session = Session(lambda: self.now)
        self.preview = self.session.propose("Prüfung 🌍")
        self.editor = fake_editor()

    def run_once(self):
        return self.session.execute_once(self.preview, self.editor, 41)

    def test_exact_input_and_readback(self):
        with redirect_stdout(StringIO()) as output:
            self.assertEqual(review(self.session, self.preview, self.editor), "verified")
        self.assertIn(self.preview.text, output.getvalue())
        self.editor.insert.assert_called_once_with(41, self.preview.text)
        self.editor.matches.assert_called_once_with(41, self.preview.text)
        self.assertIsNone(self.session.current())

    def test_foreground_switch(self):
        self.editor.focused_editor.side_effect = [41, 42]
        self.assertEqual(self.run_once(), "blocked")
        self.editor.insert.assert_not_called()

    def test_nonempty(self):
        self.editor.empty.return_value = False
        self.assertEqual(self.run_once(), "blocked")
        self.editor.insert.assert_not_called()

    def test_hotkey_cancel(self):
        self.editor.wait_for_choice.return_value = None
        with redirect_stdout(StringIO()):
            self.assertEqual(review(self.session, self.preview, self.editor), "cancelled")
        self.assertEqual(self.run_once(), "stale")
        self.editor.insert.assert_not_called()

    def test_timeout_and_close(self):
        self.now += 45
        self.assertEqual(self.run_once(), "stale")
        self.assertEqual(self.session.status(self.preview.ticket), "expired")
        self.preview = self.session.propose("new")
        self.session.close()
        self.assertEqual(self.run_once(), "stale")
        with self.assertRaises(ValueError):
            self.session.propose("later")
        self.editor.insert.assert_not_called()

    def test_timeout_during_check(self):
        def slow(_):
            self.now += 46
            return True
        self.editor.empty.side_effect = slow
        self.assertEqual(self.run_once(), "blocked")
        self.editor.insert.assert_not_called()

    def test_neither_replacement_nor_copy_can_approve(self):
        with self.assertRaises(ValueError):
            self.session.propose("new")
        forged = replace(self.preview, text="new")
        self.assertEqual(self.session.execute_once(forged, self.editor, 41), "stale")
        self.editor.insert.assert_not_called()

    def test_racing_calls(self):
        with ThreadPoolExecutor(4) as pool:
            outcomes = list(pool.map(lambda _: self.run_once(), range(16)))
        self.assertEqual(outcomes.count("verified"), 1)
        self.editor.insert.assert_called_once()

    def test_timeout_after_send(self):
        self.editor.insert.side_effect = OSError("timeout")
        self.assertEqual(self.run_once(), "unverified")
        self.assertEqual(self.run_once(), "stale")
        self.editor.insert.assert_called_once()

    def test_readback_difference(self):
        self.editor.matches.return_value = False
        self.assertEqual(self.run_once(), "unverified")
        self.assertEqual(self.session.status(self.preview.ticket), "unverified")

    def test_switched_after_send_does_not_read_another_editor(self):
        self.editor.focused_editor.side_effect = [41, 41, 19]
        self.assertEqual(self.run_once(), "unverified")
        self.editor.matches.assert_not_called()

    def test_input_limits(self):
        for text in [None, 42, " ", "x" * 161, "a\0b", "a\rb", "a\nb", "\x1b[2J", "\u202eabc", "\udfff"]:
            with self.subTest(text=text), self.assertRaises(ValueError):
                Session().propose(text)
        self.assertEqual(len(Session().propose("x" * 160).text), 160)


class Transport(unittest.TestCase):
    def setUp(self):
        self.session = Session()
        self.server = self.enterContext(Bridge(self.session))
        self.params = {"name": "desktop_propose_note", "arguments": {"text": "Test 123"}}

    def post(self, method="tools/call", params=None, headers=None, route=None, raw=None):
        data = {"jsonrpc": "2.0", "id": 5, "method": method,
                "params": self.params if params is None else params}
        conn = HTTPConnection(self.server.host, timeout=2)
        try:
            conn.request("POST", route or self.server.route, raw or json.dumps(data),
                         {"Content-Type": "application/json", **(headers or {})})
            response = conn.getresponse()
            body = response.read()
            return response.status, json.loads(body) if body else None
        finally:
            conn.close()

    def test_mcp_roundtrip(self):
        self.assertIn("tools", self.post("initialize", {})[1]["result"]["capabilities"])
        self.assertEqual(len(self.post("tools/list", {})[1]["result"]["tools"]), 2)
        _, reply = self.post()
        result = json.loads(reply["result"]["content"][0]["text"])
        self.assertEqual(result["state"], "pending")
        self.assertNotIn("Test 123", str(result))
        self.assertTrue(self.post()[1]["result"]["isError"])
        preview = self.session.current()
        self.assertEqual(preview.ticket, result["ticket"])
        self.session.execute_once(preview, fake_editor(), 41)
        _, reply = self.post(params={"name": "desktop_note_status", "arguments": {"ticket": preview.ticket}})
        self.assertIn("verified", str(reply))
        self.assertNotIn("Test 123", str(reply))

    def test_remote_cannot_grant(self):
        for key in ["approved", "hwnd", "keys", "path", "command"]:
            self.params["arguments"] = {"text": "Test", key: True}
            self.assertTrue(self.post()[1]["result"]["isError"])
        self.assertIn("error", self.post("approve")[1])
        self.assertTrue(self.post(params={"name": "desktop_click", "arguments": {}})[1]["result"]["isError"])
        self.assertIsNone(self.session.current())

    def test_origin_host_path_and_size(self):
        self.assertEqual(self.post(headers={"Origin": "null"})[0], 403)
        self.assertEqual(self.post(headers={"Host": "example.invalid"})[0], 403)
        self.assertEqual(self.post(route="/mcp")[0], 403)
        self.assertEqual(self.post(headers={"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.post(raw=b"{" * 17000)[0], 413)
        self.assertEqual(self.post(raw=b"{")[0], 400)
        self.assertEqual(self.post(headers={"MCP-Protocol-Version": "bogus"})[0], 400)
        self.assertIsNone(self.session.current())

    def test_notification_cannot_propose(self):
        result = rpc(self.session, {"jsonrpc": "2.0", "method": "tools/call", "params": self.params})
        self.assertIn("error", result)
        self.assertIsNone(self.session.current())


@unittest.skipUnless(sys.platform == "win32", "requires Windows user32")
class WindowsControl(unittest.TestCase):
    def test_disposable_native_edit(self):
        # A private, hidden, single-use Win32 control. No user's Notepad session.
        import windows as w
        C, W = w.C, w.W
        create = w.bind(w.user, "CreateWindowExW", W.HWND, W.DWORD, W.LPCWSTR, W.LPCWSTR,
                        W.DWORD, C.c_int, C.c_int, C.c_int, C.c_int,
                        W.HWND, W.HMENU, W.HINSTANCE, C.c_void_p)
        destroy = w.bind(w.user, "DestroyWindow", W.BOOL, W.HWND)
        field = create(0, "EDIT", "", 0x80000004, 0, 0, 320, 80, None, None, None, None)
        self.assertTrue(field)
        self.addCleanup(destroy, field)
        target = w.Target(field, field, 0, 0)
        session = Session()
        with patch.object(w, "focused_editor", return_value=target):
            self.assertEqual(session.execute_once(session.propose("Grüße 🌍"), w, target), "verified")
            self.assertEqual(session.execute_once(session.propose("Again"), w, target), "blocked")
            self.assertTrue(w.matches(target, "Grüße 🌍"))


if __name__ == "__main__":
    unittest.main()
