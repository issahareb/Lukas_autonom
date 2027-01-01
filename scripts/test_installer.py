# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Test the one-line installer without a network, daemon or real credentials."""
from pathlib import Path
import gzip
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
        for name in "bash grep cut tail head sed awk mkdir rmdir mv cp rm chmod tr touch whoami ls gzip gunzip tar cat date".split():
            (self.root / name).symlink_to(shutil.which(name))
        self.hash_program = "sha256sum" if shutil.which("sha256sum") else "shasum"
        (self.root / self.hash_program).symlink_to(shutil.which(self.hash_program))
        self.stub("id", "echo 1000")
        self.stub("uname", 'echo "$SYSTEM"')
        self.stub("sleep", "exit 0")
        self.stub("openssl", 'if [ "$FAIL" = random ]; then exit 1; fi; echo synthetic-token-abcdefghijklmnopqrstuvwxyz')
        self.stub("curl", """
case "$*" in
  *releases/latest*)
    echo lookup >> "$HOME/lookups"
    case "$RELEASE" in
      '') printf '%s\\n404' '{"message":"Not Found"}' ;;
      offline) exit 6 ;;
      partial) printf '%s\\n200' "$BODY"; exit 18 ;;
      custom) printf '%s\\n%s' "$BODY" "$STATUS" ;;
      *) printf '{"url":"x","tag_name": "%s","draft":false,"prerelease":false}\\n200' "$RELEASE" ;;
    esac ;;
  *get.docker.com*) touch "$HOME/bootstrap"; exit 99 ;;
  *api.github.com*/compare/*)
    [ "$ORDER" != unknown ] || exit 22
    if [ "$ORDER" = partial ]; then printf '{"status":"ahead"}'; exit 18; fi
    printf '{"url":"x","status": "%s","files":[{"status": "modified"}]}' "$ORDER" ;;
  *api.github.com*) echo "$*" >> "$HOME/refs"; echo "$REVISION"; [ "$FAIL" != partial-ref ] ;;
  *docker-compose.yml*)
    [ "$FAIL" != download ] || exit 1
    while [ "$1" != -o ]; do shift; done
    echo "fixture $REVISION" > "$2"
    if [ "$BROWSER" = 1 ]; then echo "      context: ./services/browser" >> "$2"; fi ;;
  */api/healthz*) [ "$FAIL" != health ] ;;
  *) exit 99 ;;
esac
""")
        (self.root / "volume").mkdir()
        (self.root / "volume" / "example").write_text("private fixture")
        self.stub("docker", """
echo "$*" >> "$HOME/trace"
case "$*" in
  info) [ "$FAIL" != daemon ] ;;
  'compose version') [ "$FAIL" != compose ] ;;
  'image inspect'*revision*)
    if [ "$FAIL" = wrong-revision ]; then echo stale; else echo "$REVISION"; fi ;;
  'image inspect --format'*)
    [ "$FAIL" != digest ] || exit 1
    if [ "$FAIL" = short ]; then suffix=12345; else suffix=$DIGEST; fi
    echo "ghcr.io/issahareb/lukas_autonom@sha256:$suffix" ;;
  'image inspect'*) [ "$FAIL" != no-previous ] ;;
  'compose '*config*) [ "$FAIL" != config ] ;;
  'compose '*up*) [ "$FAIL" != startup ] ;;
  'compose '*stop*)
    [ "$FAIL" != stop ] || exit 1
    touch "$HOME/stopped"
    exit 0 ;;
  'compose '*'ps -q '*)
    [ "$FAIL" != ambiguous ] || exit 1
    if [ "$APP_STOPPED" = 1 ] && [ "$*" != "compose ps -q datenbank" ]; then exit 0; fi
    [ "$LIVE" = 1 ] && echo fixture
    exit 0 ;;
  'compose '*pg_dump*)
    [ "$FAIL" != dump ] || exit 1
    [ "$FAIL" != empty ] || exit 0
    echo "-- fixture $REVISION"; echo "-- PostgreSQL database dump complete" ;;
  'compose '*tar*)
    case "$*" in *'exec -T lukas tar'*) [ "$APP_STOPPED" != 1 ] || exit 1 ;; esac
    [ "$FAIL" != files ] || exit 1
    if [ "$FAIL" = invalid-files ]; then echo broken; else tar czf - -C "$HOME/volume" .; fi ;;
  'compose '*psql*)
    case "$*" in
      *' -f -') [ "$FAIL" != restore ] || exit 1; cat > "$HOME/restored" ;;
      *'SELECT oid FROM pg_database'*) echo 12870 ;;
      *'CREATE DATABASE '*) [ "$FAIL" != no-db ] ;;
      *'ALTER DATABASE lukas RENAME'*) [ "$FAIL" != switch ] ;;
      *' -d postgres '*) exit 0 ;;
      *) cat >/dev/null
         [ "$FAIL" != state ] || exit 1
         echo lukas_notstopp
         if [ "$FAIL" = changed-at-stop ] && [ -f "$HOME/stopped" ]; then echo changed; fi ;;
    esac ;;
  'build -t lukas-browser:'*) [ "$FAIL" != browser ] ;;
  'pull '*) [ "$FAIL" != unavailable ] ;;
  'compose '*pull*) exit 0 ;;
  *) exit 98 ;;
esac
""")

    def stub(self, name, content):
        path = self.root / name
        path.write_text("#!/bin/sh\n" + content + "\n")
        path.chmod(0o700)

    def invoke(self, fail="", system="Linux", ok=False, revision="a", live=False, **env):
        result = subprocess.run([shutil.which("bash")], input=INSTALLER.read_text(),
                                cwd=self.root, capture_output=True, timeout=15, text=True,
                                env={"PATH": str(self.root), "HOME": str(self.root), "LUKAS_DIR": str(self.home),
                                     "SYSTEM": system, "FAIL": fail, "REVISION": revision * 40,
                                     "RELEASE": "v0.9.0", "ORDER": "ahead",
                                     "DIGEST": revision * 64, "LIVE": "1" if live else "0", **env})
        self.assertEqual(result.returncode, 0 if ok else 1, result.stderr)
        output = result.stdout + result.stderr
        if not ok:
            self.assertNotIn("synthetic-token", output)
        return output

    def test_pinned_browser_and_failed_browser_update(self):
        self.invoke(ok=True, BROWSER="1")
        config = (self.home / "docker-compose.yml").read_text()
        self.assertIn("Lukas_autonom.git#" + "a"*40 + ":services/browser", config)
        self.assertIn("image: lukas-browser:" + "a"*40, config)
        original = self.snapshot()
        self.invoke(fail="browser", BROWSER="1", revision="b")
        self.assertEqual(self.snapshot(), original)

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

    def test_newest_release_is_the_default(self):
        refs = lambda: (self.root / "refs").read_text().split()[-1].rsplit("/", 1)[-1]
        self.invoke(ok=True)
        self.assertEqual(refs(), "v0.9.0")
        self.invoke(ok=True, RELEASE="v0.10.12", revision="b", live=True)
        self.assertEqual(refs(), "v0.10.12")
        self.assertEqual(self.settings()["LUKAS_VERSION"], "b" * 7)

    def test_no_stable_release_stops_before_docker_and_directory_creation(self):
        for lang, message in (("en", "No stable release"), ("de", "Keine stabile Version")):
            with self.subTest(lang=lang):
                result = self.invoke(RELEASE="", LUKAS_INSTALL_LANG=lang, LUKAS_REF="")
                self.assertIn(message, result)
                self.assertIn("LUKAS_REF=main", result)
                for name in ("refs", "trace", "install directory"):
                    self.assertFalse((self.root / name).exists())
        (self.root / "docker").unlink()
        self.assertIn("No stable release", self.invoke(RELEASE="", LUKAS_BUILD="1"))
        self.assertFalse((self.root / "bootstrap").exists())

    def test_withdrawal_preserves_installation_backups_and_offline_rollback(self):
        self.invoke(ok=True, RELEASE="v0.8.0")
        self.invoke(ok=True, revision="b", live=True)
        def snapshot():
            return {p.relative_to(self.home): p.read_bytes() for p in self.home.rglob("*") if p.is_file()}
        before = snapshot()
        self.assertTrue(self.settings()["LUKAS_RESTORE_ID"])
        refs = (self.root / "refs").read_bytes()
        trace = (self.root / "trace").read_bytes()
        for release in ("", "offline", "v0.9.1-rc.1"):
            with self.subTest(release=release):
                self.invoke(RELEASE=release, live=True, revision="c", LUKAS_PORT="8077")
                self.assertEqual(snapshot(), before)
                self.assertFalse((self.home / ".lukas-install.lock").exists())
                self.assertEqual((self.root / "refs").read_bytes(), refs)
                self.assertEqual((self.root / "trace").read_bytes(), trace)
        (self.root / "lookups").unlink()
        self.invoke(ok=True, RELEASE="offline", live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(self.settings()["LUKAS_VERSION"], "a" * 7)
        self.assertFalse((self.root / "lookups").exists())

    def test_explicit_choices_bypass_release_discovery(self):
        for ref in ("main", "v0.9.0"):
            with self.subTest(ref=ref):
                self.invoke(ok=True, RELEASE="offline", LUKAS_REF=ref)
                self.assertTrue((self.root / "refs").read_text().strip().endswith("/commits/" + ref))
                self.assertFalse((self.root / "lookups").exists())

    def test_full_commit_needs_no_question(self):
        self.invoke(ok=True, RELEASE="offline", LUKAS_REF="a" * 40)
        self.assertEqual(self.settings()["LUKAS_VERSION"], "a" * 7)
        for name in ("refs", "lookups"):
            self.assertFalse((self.root / name).exists())

    def test_release_lookup_never_guesses(self):
        for tag in ("nightly", "v1;id", "v0.9", "v0.9.0-rc.1", "v00.9.0", "v0.9.0+build"):
            with self.subTest(tag=tag):
                self.assertIn("stable version tag", self.invoke(RELEASE=tag))
        self.assertIn("nicht abrufbar", self.invoke(RELEASE="offline", LUKAS_INSTALL_LANG="de"))
        self.assertFalse((self.root / "refs").exists())

    def test_release_metadata_and_transport_must_agree(self):
        valid = '{ "tag_name": "v0.9.0", "draft": false, "prerelease": false }'
        for status, body in (("403", valid), ("429", valid), ("503", valid), ("200", ""),
                             ("200", valid[:-1]), ("200", valid.replace("false", "true", 1)),
                             ("200", valid.replace('"draft": false,', '')),
                             ("200", valid.replace('"prerelease": false', '"prerelease": true')),
                             ("200", valid.replace('"draft"', '"tag_name":"v1.0.0","draft"'))):
            with self.subTest(status=status, body=body):
                self.invoke(RELEASE="custom", STATUS=status, BODY=body)
        self.invoke(RELEASE="partial", BODY=valid)
        self.assertFalse((self.root / "refs").exists())
        self.assertFalse(self.home.exists())
        self.invoke(ok=True, RELEASE="custom", STATUS="200", BODY=valid.replace(", ", ",\n  "))

    def test_older_release_does_not_replace_a_newer_installation(self):
        self.invoke(ok=True, LUKAS_REF="main")
        before = self.snapshot()
        for order in ("behind", "diverged", "unknown", "partial", ""):
            with self.subTest(order=order):
                result = self.invoke(RELEASE="v0.9.0", ORDER=order, revision="b", live=True)
                self.assertIn("Nothing was changed", result)
                self.assertEqual(self.snapshot(), before)
        # An explicit choice stays possible, and the same version is no downgrade.
        self.invoke(ok=True, RELEASE="v0.9.0", ORDER="unknown")
        self.invoke(ok=True, LUKAS_REF="v0.9.0", ORDER="behind", revision="b", live=True)

    def test_missing_installation_and_missing_docker(self):
        self.assertIn("No installation found", self.invoke(LUKAS_ZURUECK="1"))
        (self.root / "docker").unlink()
        self.assertIn("Install and start Docker Desktop", self.invoke(system="Darwin"))


    def snapshot(self):
        return {p.name: p.read_bytes() for p in self.home.iterdir() if p.is_file()}

    def settings(self):
        return dict(line.split("=", 1) for line in (self.home / ".env").read_text().splitlines()
                    if line and not line.startswith("#"))

    def test_existing_settings_and_both_shell_families(self):
        for system in ("Darwin", "Linux"):
            self.invoke(ok=True, system=system, LUKAS_PORT="8077", LUKAS_BIND="0.0.0.0")
            output = self.invoke(ok=True, system=system, BASH_COMPAT="3.2")
            self.assertIn("8077", output)
            self.assertEqual(self.settings()["LUKAS_BIND"], "0.0.0.0")
            self.assertEqual(self.settings()["LUKAS_PORT"], "8077")

    def test_failed_release_and_settings_validation_leave_no_configuration(self):
        for failure in ("partial-ref", "random", "short", "wrong-revision", "config", "download"):
            with self.subTest(failure=failure):
                self.invoke(failure)
                self.assertEqual(list(self.home.iterdir()), [])
        for settings in (dict(LUKAS_PORT="65536"), dict(LUKAS_PORT="0"),
                         dict(LUKAS_DOMAIN="https://shop.example"), dict(LUKAS_BIND="invalid-address")):
            with self.subTest(settings=settings):
                self.invoke(**settings)
                self.assertEqual(list(self.home.iterdir()), [])

    def test_update_failure_preserves_working_configuration_and_prior_release(self):
        self.invoke(ok=True, LUKAS_PORT="8077")
        (self.home / "docker-compose.yml.vorher").write_text("prior")
        before = self.snapshot()
        for failure in ("download", "config", "ambiguous", "dump", "empty", "files", "invalid-files"):
            with self.subTest(failure=failure):
                self.invoke(failure, revision="b", live=True, LUKAS_PORT="8079")
                self.assertEqual(self.snapshot(), before)
                self.assertFalse(list(self.home.glob("sicherungen/*-update.sql.gz")))

    def test_concurrent_installer_keeps_the_other_owner(self):
        self.invoke(ok=True)
        guard = self.home / ".lukas-install.lock"
        guard.mkdir()
        (guard / "owner").write_text("another session")
        before = self.snapshot()
        self.invoke(revision="b", live=True)
        self.assertEqual(self.snapshot(), before)
        self.assertTrue((guard / "owner").is_file())

    def test_rollback_uses_one_bound_set_and_a_single_database_transaction(self):
        self.invoke(ok=True)
        original = self.snapshot()
        self.invoke(ok=True, revision="b", live=True)
        updated = self.settings()
        self.assertIn("a" * 64, updated["LUKAS_IMAGE_VORHER"])
        self.assertIn("b" * 64, updated["LUKAS_IMAGE"])
        backups = self.home / "sicherungen"
        self.assertEqual(len(list(backups.glob("*-update.sql.gz"))), 1)
        for file in backups.iterdir():
            self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o600)
        # Reinstalling the same version cannot replace the last rollback pair.
        self.invoke(ok=True, revision="b", live=True)
        self.assertEqual(self.settings()["LUKAS_RESTORE_ID"], updated["LUKAS_RESTORE_ID"])
        newer = backups / "99999999-999999-9-update.sql.gz"
        newer.write_bytes(gzip.compress(b"foreign backup"))
        self.invoke(ok=True, live=True, revision="c", LUKAS_ZURUECK="1")
        self.assertEqual((self.home / "docker-compose.yml").read_bytes(), original["docker-compose.yml"])
        self.assertEqual(self.settings()["LUKAS_VERSION"], "a" * 7)
        self.assertIn("a" * 64, self.settings()["LUKAS_IMAGE"])
        self.assertNotIn("foreign", (self.root / "restored").read_text())
        self.assertIn("--single-transaction", (self.root / "trace").read_text())
        self.assertFalse(self.settings().get("LUKAS_RESTORE_ID"))

    def test_rollback_rejects_mixed_sets_and_failed_safety_copy(self):
        self.invoke(ok=True)
        self.invoke(ok=True, revision="b", live=True)
        current = self.snapshot()
        backups = self.home / "sicherungen"
        for pattern in ("*-update.sql.gz", "*-update.daten.tar.gz", "*-update.compose.yml", "*-update.meta"):
            with self.subTest(pattern=pattern):
                path = next(backups.glob(pattern))
                old = path.read_bytes()
                path.write_bytes(gzip.compress(b"wrong file"))
                self.invoke(live=True, LUKAS_ZURUECK="1")
                self.assertEqual(current, self.snapshot())
                self.assertFalse((self.root / "restored").exists())
                path.write_bytes(old)
        self.invoke("dump", live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(current, self.snapshot())
        self.assertFalse((self.root / "restored").exists())
        self.invoke("restore", live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(current, self.snapshot())

    def test_a_skipped_backup_never_points_to_an_older_database(self):
        self.invoke(ok=True)
        self.invoke(ok=True, revision="b", live=True)
        self.invoke(ok=True, revision="c", live=True, LUKAS_OHNE_SICHERUNG="1")
        self.assertFalse(self.settings().get("LUKAS_RESTORE_ID"))
        self.assertFalse(self.settings().get("LUKAS_IMAGE_VORHER"))
        self.invoke(live=True, LUKAS_ZURUECK="1")
        self.assertFalse((self.root / "restored").exists())


    def test_existing_crlf_and_unterminated_values_survive(self):
        self.invoke(ok=True, LUKAS_PORT="8078")
        env = self.home / ".env"
        env.write_bytes(env.read_bytes().replace(b"\n", b"\r\n") + b"APP_OWNER=Sample Team")
        before = self.settings()
        self.invoke(ok=True, revision="b", live=True)
        for key in ["APP_OWNER", "LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL", "POSTGRES_PASSWORD", "LUKAS_PORT"]:
            self.assertEqual(self.settings()[key], before[key])

    def test_tls_and_nondefault_port_are_kept_during_recovery(self):
        self.invoke(ok=True, LUKAS_PORT="8079", LUKAS_DOMAIN="shop.example")
        self.invoke(ok=True, live=True, revision="b")
        self.invoke(ok=True, live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(self.settings()["LUKAS_PORT"], "8079")
        self.assertEqual(self.settings()["LUKAS_PUBLIC_URL"], "https://shop.example")
        self.assertIn("compose --profile https up", (self.root / "trace").read_text())

    def test_downgrade_remains_available_when_the_new_application_cannot_boot(self):
        self.invoke(ok=True)
        self.invoke("startup", live=True, revision="b")
        self.invoke(ok=True, live=True, APP_STOPPED="1", LUKAS_ROLLBACK="1")
        trace = (self.root / "trace").read_text()
        self.assertIn("--entrypoint tar", trace)
        self.assertIn("--no-deps", trace)
        self.assertIn("a" * 64, self.settings()["LUKAS_IMAGE"])

    def test_incomplete_login_material_is_never_used(self):
        self.stub("openssl", "echo short")
        self.invoke()
        self.assertFalse((self.home / ".env").exists())

    def test_darwin_can_hash_with_shasum(self):
        if not shutil.which("shasum"):
            self.skipTest("No platform shasum installed")
        if self.hash_program == "sha256sum":
            (self.root / self.hash_program).unlink()
            (self.root / "shasum").symlink_to(shutil.which("shasum"))
        self.invoke(ok=True, system="Darwin")
        self.invoke(ok=True, revision="b", live=True, system="Darwin")
        self.invoke(ok=True, system="Darwin", LUKAS_ROLLBACK="1", live=True)
        self.assertIn("a" * 64, self.settings()["LUKAS_IMAGE"])

    def test_old_sets_expire_together_and_unrelated_archives_survive(self):
        self.invoke(ok=True)
        folder = self.home / "sicherungen"
        folder.mkdir()
        foreign = folder / "old-manual.sql.gz"
        foreign.write_bytes(b"private")
        for rev in "bcdef0":
            self.invoke(ok=True, revision=rev, live=True)
        self.assertEqual(foreign.read_bytes(), b"private")
        protected = self.settings()["LUKAS_RESTORE_ID"]
        for extension in ("meta", "sql.gz", "compose.yml", "daten.tar.gz"):
            self.assertEqual(len(list(folder.glob("*-update." + extension))), 5)
            self.assertTrue((folder / (protected + "." + extension)).is_file())

    def test_new_private_install_and_explicit_operator_preferences(self):
        self.invoke(ok=True)
        local = self.home / "lukas.env"
        self.assertIn("LUKAS_DIRECT_SSH_COMMANDS=false", local.read_text().splitlines())
        self.assertIn("LUKAS_TELEFON_STRENG=true", local.read_text().splitlines())
        self.assertIn("LUKAS_SENSITIVE_PROFILE=none", local.read_text().splitlines())
        choices = "LUKAS_DIRECT_SSH_COMMANDS=true\nLUKAS_TELEFON_STRENG=false\n"
        local.write_text(choices)
        self.invoke(ok=True, live=True, revision="b")
        self.assertEqual(local.read_text(), choices)
        self.invoke(ok=True, live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(local.read_text(), choices)

    def test_existing_operator_file_on_first_install_is_preserved(self):
        self.home.mkdir()
        local = self.home / "lukas.env"
        local.write_text("LUKAS_TELEFON_STRENG=false\n")
        self.invoke(ok=True)
        self.assertEqual(local.read_text(), "LUKAS_TELEFON_STRENG=false\n")

    def test_partial_or_ambiguous_installs_never_replace_local_files(self):
        self.home.mkdir()
        config = self.home / "docker-compose.yml"
        config.write_text("existing project\n")
        self.invoke()
        self.assertEqual(self.snapshot(), {"docker-compose.yml": b"existing project\n"})
        config.unlink()
        self.invoke(ok=True)
        env = self.home / ".env"
        original = env.read_text()
        for key in ["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL", "POSTGRES_PASSWORD"]:
            for damaged in (original.replace(key + "=", "MISSING="), original + "\n" + key + "=other\n"):
                with self.subTest(key=key):
                    env.write_text(damaged)
                    before = self.snapshot()
                    self.invoke(ok=False, live=True, revision="b")
                    self.assertEqual(self.snapshot(), before)

    def test_ambient_compose_settings_cannot_override_the_installer(self):
        self.invoke(ok=True)
        before = self.settings()
        self.stub("docker", """
case "$*" in
  'compose '*)
    if [ -n "$POSTGRES_PASSWORD$LUKAS_API_TOKEN$LUKAS_TRESOR_SCHLUESSEL$COMPOSE_FILE$COMPOSE_ENV_FILES" ]; then
      exit 1
    fi ;;
esac
""" + (self.root / "docker").read_text())
        self.invoke(ok=True, live=True, revision="b", POSTGRES_PASSWORD="wrong",
                    LUKAS_API_TOKEN="ambient", LUKAS_TRESOR_SCHLUESSEL="ambient",
                    COMPOSE_FILE="wrong.yml", COMPOSE_ENV_FILES="sibling.env")
        for key in ["LUKAS_API_TOKEN", "LUKAS_TRESOR_SCHLUESSEL", "POSTGRES_PASSWORD"]:
            self.assertEqual(self.settings()[key], before[key])
        self.assertNotIn("--remove-orphans", (self.root / "trace").read_text())

    def test_failed_or_racing_switch_cannot_consume_the_pair(self):
        self.invoke(ok=True)
        self.invoke(ok=True, live=True, revision="b")
        before = self.snapshot()
        for fail in ("state", "changed-at-stop", "no-db", "stop", "switch"):
            with self.subTest(fail=fail):
                self.invoke(fail, live=True, LUKAS_ROLLBACK="1")
                self.assertEqual(self.snapshot(), before)
                self.assertNotIn("'DROP DATABASE lukas'", (self.root / "trace").read_text())

    def test_invalid_activation_rejects_unmanaged_settings(self):
        self.home.mkdir()
        (self.home / ".env").write_text("APP_OWNER=Another project\n")
        before = self.snapshot()
        self.invoke(live=True, LUKAS_SKIP_BACKUP="1")
        self.assertEqual(self.snapshot(), before)


if __name__ == "__main__":
    unittest.main()
