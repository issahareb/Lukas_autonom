# SPDX-License-Identifier: AGPL-3.0-only
"""A local operator owns the only transition from preview to execution."""
from dataclasses import dataclass
from secrets import token_hex
from threading import Lock
from time import monotonic
from unicodedata import category


def checked_text(value):
    # One visible line. No terminal escapes, direction overrides or embedded NUL.
    if (type(value) is not str or not value.strip() or len(value) > 160
            or any(not c.isprintable() or category(c) in {"Cf", "Cs"} for c in value)):
        raise ValueError("invalid_text")
    return value


@dataclass(frozen=True)
class Preview:
    ticket: str
    text: str
    deadline: float


class Session:
    def __init__(self, clock=monotonic):
        self.clock = clock
        self.lock = Lock()
        self.pending = None
        self.results = {}
        self.closed = False
        self.running = False

    def _finish(self, ticket, state):
        self.results[ticket] = state
        self.pending = None

    def _expire(self):
        if self.pending and self.clock() >= self.pending.deadline:
            self._finish(self.pending.ticket, "expired")

    def propose(self, text):
        text = checked_text(text)
        with self.lock:
            self._expire()
            if self.closed or self.pending or self.running:
                raise ValueError("unavailable")
            if len(self.results) >= 64:
                del self.results[next(iter(self.results))]
            self.pending = Preview(token_hex(16), text, self.clock() + 45)
            self.results[self.pending.ticket] = "pending"
            return self.pending

    def current(self):
        with self.lock:
            self._expire()
            return self.pending

    def status(self, ticket):
        with self.lock:
            self._expire()
            return self.results.get(ticket, "unknown")

    def reject(self, preview):
        with self.lock:
            self._expire()
            if self.pending is preview and preview:
                self._finish(preview.ticket, "cancelled")

    def close(self):
        with self.lock:
            self.closed = True
            if self.pending:
                self._finish(self.pending.ticket, "cancelled")

    def execute_once(self, preview, desktop, selected):
        # The local hotkey handler supplies the window. No remote HWND, key,
        # command, approval flag or executable is part of the tool protocol.
        with self.lock:
            self._expire()
            if not preview or self.pending is not preview:
                return "stale"
            self._finish(preview.ticket, "checking")
            self.running = True

        state = "blocked"
        try:
            if (selected and desktop.focused_editor() == selected
                    and desktop.empty(selected)
                    and desktop.focused_editor() == selected
                    and not self.closed and self.clock() < preview.deadline):
                # Timeout after dispatch is ambiguous. Never retry a write.
                state = "unverified"
                desktop.insert(selected, preview.text)
                if (desktop.focused_editor() == selected
                        and desktop.matches(selected, preview.text)):
                    state = "verified"
        except OSError:
            pass
        finally:
            with self.lock:
                self.running = False
                self._finish(preview.ticket, state)
        return state
