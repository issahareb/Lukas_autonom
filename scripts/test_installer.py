# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Test the one-line installer without a network, daemon or real credentials."""
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import unittest

INSTALLER = Path(__file__).resolve().parents[1] / "install.sh"


class Installer(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.home = self.root / "install directory"
        for name in "bash grep cut tail head sed mkdir mv cp rm chmod tr touch whoami".split():
            (self.root / name).symlink_to(shutil.which(name))
        self.stub("id", "echo 1000")
        self.stub("uname", 'echo "$SYSTEM"')
        self.stub("sleep", "exit 0")
        self.stub("openssl", "echo synthetic-token")
        self.stub("curl", """
case "$*" in
  *api.github.com*) echo 0123456789abcdef0123456789abcdef01234567 ;;
  *docker-compose.yml.neu*) echo fake > docker-compose.yml.neu ;;
  */api/healthz*) [ "$FAIL" != health ] ;;
  *) exit 99 ;;
esac
""")
        self.stub("docker", """
case "$*" in
  info) [ "$FAIL" != daemon ] ;;
  'compose version') [ "$FAIL" != compose ] ;;
  'image inspect'*) [ "$FAIL" != digest ] && echo ghcr.io/issahareb/lukas_autonom@sha256:12345 ;;
  'compose up'*) [ "$FAIL" != startup ] ;;
  'compose ps'*) exit 0 ;;
  'pull '*) [ "$FAIL" != unavailable ] ;;
  'compose pull '*) exit 0 ;;
  *) exit 98 ;;
esac
""")

    def stub(self, name, content):
        path = self.root / name
        path.write_text("#!/bin/sh\n" + content + "\n")
        path.chmod(0o700)

    def invoke(self, fail="", system="Linux", ok=False, **env):
        result = subprocess.run([shutil.which("bash")], input=INSTALLER.read_text(),
                                cwd=self.root, capture_output=True, timeout=15, text=True,
                                env={"PATH": str(self.root), "HOME": str(self.root), "LUKAS_DIR": str(self.home),
                                     "SYSTEM": system, "FAIL": fail, **env})
        self.assertEqual(result.returncode, 0 if ok else 1, result.stderr)
        output = result.stdout + result.stderr
        if not ok:
            self.assertNotIn("synthetic-token", output)
        return output

    def test_errors(self):
        for fail, en, de in [
            ("daemon", "Docker is not running", "Docker läuft nicht"),
            ("compose", "Docker Compose v2 is missing", "Docker Compose v2 fehlt"),
            ("digest", "Could not read the image digest", "Prüfsumme des Images nicht lesbar"),
            ("startup", "could not start Lukas", "konnte Lukas nicht starten"),
            ("health", "Lukas is not responding", "Lukas antwortet nicht"),
        ]:
            with self.subTest(fail=fail):
                self.assertIn(en, self.invoke(fail, LANG="de_AT.UTF-8", LUKAS_INSTALL_LANG="en"))
                self.assertIn(de, self.invoke(fail, LANG="de_CH.UTF-8"))

    def test_wsl_missing_integration(self):
        (self.root / "docker").unlink()
        for var in ("WSL_DISTRO_NAME", "WSL_INTEROP"):
            result = self.invoke(**{var: "test"})
            self.assertIn("enable WSL integration", result)
            self.assertNotIn("get.docker.com", result)

    def test_wsl_with_integration(self):
        self.assertIn("Lukas is running", self.invoke(ok=True, WSL_DISTRO_NAME="Ubuntu"))

    def test_macos_with_docker_desktop(self):
        self.assertIn("Lukas is running", self.invoke(ok=True, system="Darwin"))

    def test_blocked_release_keeps_configuration_and_rollback(self):
        self.invoke("unavailable")
        self.assertFalse(any(self.home.iterdir()))
        self.invoke(ok=True)
        (self.home / "docker-compose.yml.vorher").write_text("previous")
        (self.home / "docker-compose.yml").write_text("running")
        snapshot = lambda: {p.name: p.read_bytes() for p in self.home.iterdir()}
        before = snapshot()
        for fail in ("unavailable", "digest"):
            self.invoke(fail, LUKAS_PORT="8077")
            self.assertEqual(snapshot(), before)
        self.stub("cosign", "exit 1")
        self.assertIn("Signature verification failed", self.invoke())
        self.assertEqual(snapshot(), before)

    def test_native_windows(self):
        for system in ("MINGW64_NT", "CYGWIN_NT", "MSYS_NT"):
            message = self.invoke(system=system)
            self.assertIn("WSL 2", message)
            self.assertNotIn("Lukas-Desktop", message)

    def test_first_run_and_update(self):
        result = self.invoke(ok=True)
        self.assertIn("Lukas is running", result)
        self.assertEqual(result.count("synthetic-token"), 1)
        self.assertIn("http://127.0.0.1:8080", result)
        self.assertEqual(stat.S_IMODE((self.home / ".env").stat().st_mode), 0o600)
        second = self.invoke(ok=True, LUKAS_INSTALL_LANG="de")
        self.assertIn("Login-Token unverändert", second)
        self.assertNotIn("synthetic-token", second)

    def test_missing_installation_and_missing_docker(self):
        self.assertIn("No installation found", self.invoke(LUKAS_ZURUECK="1"))
        (self.root / "docker").unlink()
        self.assertIn("Install and start Docker Desktop", self.invoke(system="Darwin"))


if __name__ == "__main__":
    unittest.main()
