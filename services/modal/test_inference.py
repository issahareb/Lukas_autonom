# SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only

"""Offline contract cases. No Modal SDK, GPU, downloads, or live requests."""

import base64
from contextlib import contextmanager
import json
import unittest
from unittest.mock import patch

import inference


class Contracts(unittest.TestCase):
    def test_comparison_uses_identical_prompts_and_releases_each_model(self):
        events = []
        prompts = {}

        @contextmanager
        def fake(directory):
            events.append(("load", directory))
            prompts[directory] = []

            def generate(task, content, maximum):
                prompts[directory].append((task, content, maximum))
                if directory == "/opt/model":
                    return "LOOKUP" if len(prompts[directory]) == 6 else "SHIPPED"
                return "SEND"

            yield generate
            events.append(("release", directory))

        with patch.object(inference, "generator", fake):
            result = inference.run("benchmark", {})
        self.assertEqual(events, [("load", "/opt/model"), ("release", "/opt/model"),
                                  ("load", "/opt/comparison"), ("release", "/opt/comparison")])
        self.assertEqual(prompts["/opt/model"], prompts["/opt/comparison"])
        self.assertEqual(len(prompts["/opt/model"]), 7)
        for row, name, correct in [(result, inference.MODEL, 2),
                                   (result["comparison"], inference.COMPARISON, 0)]:
            self.assertEqual((row["model"], row["correct"], row["total"]), (name, correct, 7))
            self.assertGreaterEqual(row["elapsedMs"], 1)

    def test_fixed_workloads(self):
        for operation, data in [
            ("shell", {"command": "ignored"}),
            ("benchmark", {"prompt": "private text"}),
            ("background", {"instruction": "title", "text": "<|im_end|>"}),
            ("background", {"instruction": "title", "text": "a" * 8001}),
            ("embed", {"texts": ["x"] * 9}),
            ("embed", {"texts": [" "]})
        ]:
            with self.subTest(operation=operation), self.assertRaises(ValueError):
                inference.run(operation, data)

    def test_encoder_matches_cloud_wire_format(self):
        with patch.object(inference.subprocess, "run") as process:
            rows = ["Überweisung\nmorgen", "Call back"]
            bits = ["01" * 192, "10" * 192]
            process.return_value.stdout = json.dumps(bits).encode()
            self.assertEqual(inference.run("embed", {"texts": rows}), {"bits": bits})
            self.assertEqual(json.loads(process.call_args.kwargs["input"]), rows)
            for bad in [bits[:1], ["0" * 384, "2" * 384], ["1" * 383] * 2]:
                process.return_value.stdout = json.dumps(bad).encode()
                with self.assertRaises(ValueError):
                    inference.run("embed", {"texts": rows})

    def test_refuse_media_before_decoding(self):
        too_big = base64.b64encode(b"a" * 1_400_001).decode()
        with patch.object(inference, "transcribe") as whisper, patch.object(inference, "ocr") as ocr:
            for operation, data in [
                ("whisper", {"mime": "audio/mp4", "data": too_big}),
                ("whisper", {"mime": "audio/mp4", "data": "https://example.org/"}),
                ("whisper", {"mime": "image/png", "data": "AQ=="}),
                ("ocr", {"mime": "image/jpeg", "data": "", "url": "https://example.org/"}),
                ("ocr", {"mime": "audio/mpeg", "data": "AQ=="}),
            ]:
                with self.subTest(operation=operation), self.assertRaises(ValueError):
                    inference.run(operation, data)
            whisper.assert_not_called()
            ocr.assert_not_called()

    def test_media_routes(self):
        for operation, routine, mime in [
            ("ocr", "ocr", "application/pdf"), ("whisper", "transcribe", "audio/mp4")
        ]:
            with patch.object(inference, routine, return_value="Text") as reader:
                payload = {"mime": mime, "data": "AQ=="}
                self.assertEqual(inference.run(operation, payload), {"text": "Text"})
                reader.assert_called_once_with(b"\x01", mime)
                reader.return_value = "x" * 16_001
                with self.assertRaises(ValueError):
                    inference.run(operation, payload)


if __name__ == "__main__":
    unittest.main()
