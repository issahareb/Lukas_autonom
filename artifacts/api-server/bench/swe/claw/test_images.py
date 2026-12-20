# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Image alias and pull failure checks with a local Docker stub."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class ImageChecks(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.tasks = self.root / "tasks"
        self.tasks.write_text("test__worker-1")
        self.bin = self.root / "docker"
        self.bin.write_text("""#!/bin/bash
echo "$*" >> commands
case "$1" in
  image)
    case "$3" in
      mirror.gcr.io/*) test -f mirror && cat mirror || exit 1;;
      swebench/*) test -f remote && cat remote || exit 1;;
      *) test -f local && cat local || exit 1;;
    esac ;;
  pull) echo reference > mirror ;;
  tag)
    if [[ -f fail ]]; then exit 1; fi
    if [[ "$3" == swebench/* ]]; then cp mirror remote; else cp remote local; fi ;;
  *) exit 98 ;;
esac
""")
        self.bin.chmod(0o700)

    def invoke(self, ok):
        r = subprocess.run(["bash", Path(__file__).with_name("images.sh"), self.tasks],
                           env=dict(PATH=str(self.root)+os.pathsep+os.defpath), cwd=self.root,
                           capture_output=True, timeout=5)
        self.assertEqual(r.returncode == 0, ok)

    def test_existing_official_image_can_supply_the_missing_local_alias(self):
        (self.root / "remote").write_text("existing")
        self.invoke(True)
        self.assertEqual((self.root / "local").read_text(), "existing")
        self.assertNotIn("pull", (self.root / "commands").read_text())

    def test_conflicting_image_aliases_are_never_overwritten(self):
        (self.root / "remote").write_text("one")
        (self.root / "local").write_text("two")
        self.invoke(False)
        self.assertEqual((self.root / "local").read_text(), "two")

    def test_tag_failure_blocks_the_pass(self):
        (self.root / "fail").touch()
        self.invoke(False)

    def test_bad_id_never_reaches_docker(self):
        self.tasks.write_text("../outside\n")
        self.invoke(False)
        self.assertFalse((self.root / "commands").exists())

    def test_missing_newline_does_not_drop_the_last_instance(self):
        self.invoke(True)
        self.assertTrue((self.root / "local").exists())


if __name__ == "__main__":
    unittest.main()
