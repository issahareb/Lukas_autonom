# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Run one private evaluation session over standard input and output."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lukas_review.client import (
    Journal,
    LIMIT,
    Profile,
    ReviewHeld,
    Session,
    decode,
    encode,
    require,
)


class Options(argparse.ArgumentParser):
    def error(self, message):
        raise ReviewHeld("invalid_options_use_help")


def read():
    raw = sys.stdin.buffer.readline(LIMIT + 1)
    if not raw:
        return None
    require(len(raw) <= LIMIT and raw.endswith(b"\n"), "incomplete_input")
    frame = decode(raw)
    require(isinstance(frame, dict))
    return frame


def send(data):
    sys.stdout.buffer.write(encode(data))
    sys.stdout.buffer.flush()


def main():
    parser = Options(description=__doc__, allow_abbrev=False)
    parser.add_argument(
        "--model",
        required=True,
        help="Local model ID or alias. Never enter a credential.",
    )
    parser.add_argument(
        "--port",
        default=11434,
        type=int,
        help="IPv4 loopback port of a trusted OpenAI-compatible server",
    )
    parser.add_argument(
        "--gateway",
        action="store_true",
        help="Use your own local proxy to an external provider",
    )
    parser.add_argument(
        "--allow-paid",
        action="store_true",
        help="Acknowledge possible provider charges and off-host data transmission",
    )
    parser.add_argument(
        "--max-calls",
        type=int,
        required=True,
        help="Maximum calls in this process, including pre-action repairs",
    )
    parser.add_argument("--journal-dir", help="Private absolute host directory outside the guest")
    parser.add_argument("--task-id", help="Stable host task ID, reused across restarts and models")
    parser.add_argument("--max-output-tokens", type=int, default=2048)
    parser.add_argument("--timeout-seconds", type=int, default=90)
    parser.add_argument("--temperature", type=float)
    parser.add_argument("--seed", type=int)
    session = None
    try:
        args = parser.parse_args()
        profile = Profile(
            args.model,
            args.port,
            "gateway" if args.gateway else "local",
            args.allow_paid,
            args.max_calls,
            args.max_output_tokens,
            args.timeout_seconds,
            seed=args.seed,
            temperature=args.temperature,
        )
        frame = read()
        require(
            type(frame) is dict and set(frame) == {"policy", "tools"},
            "expected_policy_and_tools",
        )
        journal = None
        if frame["tools"]:
            require(args.journal_dir and args.task_id, "journal_required")
            journal = Journal(args.journal_dir, args.task_id)
        with Session(profile, frame["policy"], frame["tools"], journal=journal) as session:
            send({"ready": True, "schema": "lukas.agent.v2"})
            last = None
            while (turn := read()) is not None:
                last = session.step(turn)
                envelope = {"message": last, "stats": session.stats}
                if session.action_id:
                    envelope["action_id"] = session.action_id
                send(envelope)
            require(not last or not last.get("tool_calls"), "tool_result_required")
        return 0
    except ReviewHeld as err:
        send({"hold": str(err), "stats": session.stats if session else None})
    except (OSError, ValueError):
        print("HOLD Check local input and output pipes.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
