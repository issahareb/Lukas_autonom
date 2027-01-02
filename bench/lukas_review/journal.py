# SPDX-License-Identifier: AGPL-3.0-only
"""Durable, host-only review actions. The worker, model and guest have no DB access."""
import hashlib
import json
import os
import re
import secrets
import sqlite3
import stat
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path


class ReviewHeld(RuntimeError):
    """Stop for review. A hold is never authority to retry."""


def require(condition, reason="invalid_request"):
    if not condition:
        raise ReviewHeld(reason)


def digest(value):
    try:
        raw = json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False,
                         separators=(",", ":")).encode()
    except (TypeError, ValueError, RecursionError):
        raise ReviewHeld("invalid_binding") from None
    return hashlib.sha256(raw).hexdigest()


def target(value):
    require(type(value) is str and 0 < len(value) <= 1024 and value.isprintable()
            and value == value.strip(), "invalid_destination")
    return digest(value)


@dataclass(frozen=True)
class Dispatch:
    action_id: str
    challenge: str
    tool: str
    arguments_hash: str
    destination_hash: str


@dataclass(frozen=True)
class Observation:
    # Construct only from the actual executor's response or an independent lookup.
    action_id: str
    challenge: str
    tool: str
    arguments: dict
    destination: str
    content: str
    reference: str


class Journal:
    """One stable task scope per isolated run, regardless of provider or process."""

    def __init__(self, directory, task_id):
        require(type(task_id) is str and re.fullmatch(r"[a-zA-Z0-9._:-]{1,160}", task_id),
                "invalid_task_id")
        self.task = digest(task_id)
        root = Path(directory)
        require(root.is_absolute() and not root.is_symlink() and root.is_dir(),
                "private_journal_required")
        if os.name == "posix":
            info = root.stat()
            require(info.st_uid == os.getuid() and not info.st_mode & 0o077,
                    "private_journal_required")
        self.path = root / "review-actions.sqlite3"
        require(not self.path.is_symlink(), "private_journal_required")
        if self.path.exists():
            info = self.path.stat()
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "invalid_journal")
        with self.transaction() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS actions_v2(
                task TEXT NOT NULL, slot INTEGER NOT NULL, action_id TEXT NOT NULL UNIQUE,
                tool TEXT NOT NULL, args TEXT NOT NULL, destination TEXT, challenge TEXT,
                state TEXT NOT NULL CHECK(state IN ('proposed','running','confirmed')),
                result TEXT, reference TEXT, receipt TEXT UNIQUE,
                PRIMARY KEY(task,slot))""")
            db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS unique_dispatch_challenge
                          ON actions_v2(challenge) WHERE challenge IS NOT NULL""")
            db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS one_pending_per_task
                          ON actions_v2(task) WHERE state != 'confirmed'""")

    @contextmanager
    def transaction(self):
        try:
            db = sqlite3.connect(self.path, timeout=5, isolation_level=None)
            try:
                db.row_factory = sqlite3.Row
                db.execute("PRAGMA synchronous=FULL")
                db.execute("BEGIN IMMEDIATE")
                yield db
                db.commit()
            finally:
                db.close()
        except sqlite3.Error:
            raise ReviewHeld("journal_unavailable") from None

    def resume(self, completed):
        with self.transaction() as db:
            rows = db.execute("SELECT state FROM actions_v2 WHERE task=? ORDER BY slot",
                              (self.task,)).fetchall()
            require(not any(r["state"] == "running" for r in rows), "outcome_unknown")
            require(sum(r["state"] == "confirmed" for r in rows) == completed,
                    "verified_history_required")

    def propose(self, slot, tool, args):
        require(type(args) is dict and type(tool) is str)
        fingerprint = digest(args)
        with self.transaction() as db:
            row = db.execute("SELECT * FROM actions_v2 WHERE task=? AND slot=?",
                             (self.task, slot)).fetchone()
            if row:
                require(row["state"] == "proposed", "dispatch_blocked")
                require((row["tool"], row["args"]) == (tool, fingerprint), "proposal_changed")
                return row["action_id"]
            count = db.execute("SELECT count(*) FROM actions_v2 WHERE task=? AND state='confirmed'",
                               (self.task,)).fetchone()[0]
            require(count == slot, "verified_history_required")
            action = secrets.token_hex(24)
            db.execute("""INSERT INTO actions_v2(task,slot,action_id,tool,args,state)
                          VALUES(?,?,?,?,?,'proposed')""",
                       (self.task, slot, action, tool, fingerprint))
            return action

    def claim(self, action, tool, approved_args, destination):
        """Pass independently approved values. Commit before the executor is called."""
        require(type(approved_args) is dict)
        ticket = Dispatch(action, secrets.token_hex(24), tool, digest(approved_args),
                          target(destination))
        with self.transaction() as db:
            changed = db.execute("""UPDATE actions_v2 SET state='running',destination=?,challenge=?
                WHERE task=? AND action_id=? AND tool=? AND args=? AND state='proposed'""",
                (ticket.destination_hash, ticket.challenge, self.task, action, tool,
                 ticket.arguments_hash))
            require(changed.rowcount == 1, "dispatch_blocked")
        return ticket

    def pending(self):
        """Recovery is read-only. This handle is NOT a second permission to execute."""
        with self.transaction() as db:
            row = db.execute("""SELECT action_id,challenge,tool,args,destination FROM actions_v2
                                WHERE task=? AND state='running'""", (self.task,)).fetchone()
            return Dispatch(*row) if row else None

    def reconcile(self, lookup):
        """Query the executor by stable ID. A lookup can never issue a dispatch grant."""
        ticket = self.pending()
        require(ticket is not None, "no_pending_action")
        try:
            observed = lookup(ticket.action_id)
        except Exception:
            raise ReviewHeld("outcome_unknown") from None
        require(type(observed) is Observation and observed.action_id == ticket.action_id,
                "outcome_unknown")
        return self.confirm(observed)

    def confirm(self, observed):
        """Trusted executor only. Use the same path for a verified read-only reconciliation."""
        require(type(observed) is Observation and type(observed.arguments) is dict
                and type(observed.content) is str and len(observed.content.encode()) <= 2_000_000,
                "invalid_observation")
        receipt = secrets.token_hex(32)
        with self.transaction() as db:
            changed = db.execute("""UPDATE actions_v2
                SET state='confirmed',result=?,reference=?,receipt=?
                WHERE task=? AND action_id=? AND challenge=? AND tool=? AND args=?
                  AND destination=? AND state='running'""",
                (digest(observed.content), target(observed.reference), receipt, self.task,
                 observed.action_id, observed.challenge, observed.tool, digest(observed.arguments),
                 target(observed.destination)))
            require(changed.rowcount == 1, "unverified_receipt")
        return receipt

    def verified(self, slot, tool, args, content):
        """Return metadata only for the exact result already attested by the host."""
        with self.transaction() as db:
            row = db.execute("""SELECT action_id,destination,receipt FROM actions_v2
                WHERE task=? AND slot=? AND tool=? AND args=? AND result=? AND state='confirmed'""",
                (self.task, slot, tool, digest(args), digest(content))).fetchone()
            require(row is not None, "unverified_receipt")
            return tuple(row)
