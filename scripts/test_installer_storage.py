# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Exercise install.sh with an ephemeral private Unix-socket PostgreSQL.

Requires initdb, pg_ctl, psql, pg_dump, createdb and the Compose v2 CLI.
Only config -q reaches Docker. The test never starts a container, contacts
an image registry or takes an operator-supplied database connection.
"""

import gzip
import os
from pathlib import Path
import secrets
import shutil
import stat
import subprocess
import unittest

import test_installer as fixture


class Storage(unittest.TestCase):
    def setUp(self):
        self.tool = fixture.Installer("test_first_run_and_update")
        self.addCleanup(self.tool.doCleanups)
        self.tool.setUp()
        root = self.tool.root
        self.assertEqual(stat.S_IMODE(root.stat().st_mode), 0o700)
        self.bin = Path(shutil.which("initdb") or "/missing/initdb").absolute().parent
        for program in ("pg_ctl", "psql", "createdb", "initdb", "pg_dump"):
            self.assertTrue((self.bin / program).is_file(), "Add the PostgreSQL bin directory to PATH")
        docker = shutil.which("docker")
        self.assertIsNotNone(docker, "Install the Docker Compose v2 client")
        key = secrets.token_hex(24)
        for name, value in (("bootstrap", key), ("pass", "*:*:*:lukas:" + key)):
            with (root / name).open("x") as f:
                os.fchmod(f.fileno(), 0o600)
                f.write(value + "\n")
        self.pg = dict(PGUSER="lukas", PGHOST=str(root), PGDATABASE="lukas",
                       PGPASSFILE=str(root / "pass"), PGCONNECT_TIMEOUT="5")
        self.run_pg("initdb", "-D", str(root / "pg"), "-U", "lukas", "--locale=C",
                    "-E", "UTF8", "--auth=scram-sha-256", "--pwfile=" + str(root / "bootstrap"))
        # PostgreSQL escapes single quotes by doubling them in its config.
        with (root / "pg" / "postgresql.conf").open("a") as f:
            f.write("\nlisten_addresses = ''\nunix_socket_directories = '" +
                    str(root).replace("'", "''") + "'\n")
        self.run_pg("pg_ctl", "-D", str(root / "pg"), "-w", "-l", str(root / "server.log"), "start")
        self.addCleanup(self.run_pg, "pg_ctl", "-D", str(root / "pg"), "-w", "stop", "-m", "fast")
        self.run_pg("createdb", "lukas")
        migrations = fixture.INSTALLER.parent / "lib/db/migrations"
        for ddl in sorted(migrations.glob("*.sql")):
            self.run_pg("psql", "-Xq", "-v", "ON_ERROR_STOP=1", "-f", str(ddl))
        self.sql("CREATE TABLE receipt (id serial PRIMARY KEY, label text NOT NULL);" +
                 "INSERT INTO receipt(label) VALUES ('first'), ('pending');")
        self.settings = {**self.pg, "TEST_PG_BIN": str(self.bin), "TEST_DOCKER": docker,
                         "DEFINITION": str(fixture.INSTALLER.parent / "docker-compose.yml")}
        self.tool.stub("curl", (root / "curl").read_text().replace(
            'echo "fixture $REVISION" > "$2"', 'cp "$DEFINITION" "$2"'))
        self.tool.stub("docker", r"""
case "$*" in
  'compose --project-directory '*' config -q')
    echo checked >> "$HOME/validated"
    exec "$TEST_DOCKER" "$@" ;;
  'compose exec -T datenbank pg_dump '*)
    shift 5
    exec "$TEST_PG_BIN/pg_dump" "$@" ;;
  'compose exec -T datenbank psql '*)
    shift 5
    case "$FAIL $*" in
      'switch '*'ALTER DATABASE lukas RENAME TO '*)
        # Issue a real error after the first rename inside the transaction.
        for value in "$@"; do first="${value%%;*}"; done
        exec "$TEST_PG_BIN/psql" -X -q -U lukas -d postgres -v ON_ERROR_STOP=1 --single-transaction -c "$first; SELECT 1/0" ;;
    esac
    if [ "$FAIL" = late ] && [ "${*% -f -}" != "$*" ]; then
      { cat; printf '\nSELECT 1 / 0;\n'; } | "$TEST_PG_BIN/psql" "$@"
      exit $?
    fi
    exec "$TEST_PG_BIN/psql" "$@" ;;
esac
""" + (root / "docker").read_text())
        self.install()
        self.install(revision="b", live=True)
        self.sql("INSERT INTO receipt(label) VALUES ('later');")

    def run_pg(self, exe, *args):
        env = dict(PATH=os.environ["PATH"], HOME=str(self.tool.root), **self.pg)
        return subprocess.run([self.bin / exe, *args], env=env, text=True, check=True,
                              capture_output=True, timeout=45).stdout.strip()

    def sql(self, sql):
        return self.run_pg("psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-c", sql)

    def install(self, ok=True, **options):
        return self.tool.invoke(ok=ok, **self.settings, **options)

    def test_schema_switch_retains_the_newer_database_offline(self):
        self.sql("CREATE TABLE new_version_only (id int); INSERT INTO new_version_only VALUES (1)")
        self.install(live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(self.sql("SELECT to_regclass('public.new_version_only') IS NULL"), "t")
        self.assertEqual(self.sql("SELECT count(*) FROM pg_database WHERE datname LIKE 'lukas_archive_%' "
                                  "AND NOT datallowconn"), "1")
        self.assertEqual(self.sql("SELECT count(*) FROM receipt"), "2")

    def test_later_effects_or_revocation_require_reconciliation(self):
        before = self.tool.snapshot()
        for change, cleanup in [
            ("INSERT INTO lukas_aktionen (werkzeug,fingerabdruck,status) VALUES ('mail','x','erfolgreich')",
             "DELETE FROM lukas_aktionen"),
            ("INSERT INTO lukas_notstopp (aktiv) VALUES (true)", "DELETE FROM lukas_notstopp"),
            ("CREATE TABLE lukas_spend_accounts (id text PRIMARY KEY); "
             "INSERT INTO lukas_spend_accounts VALUES ('new')", "DROP TABLE lukas_spend_accounts"),
        ]:
            with self.subTest(change=change):
                self.sql(change)
                self.install(ok=False, live=True, LUKAS_ROLLBACK="1")
                self.assertEqual(self.tool.snapshot(), before)
                self.assertEqual(self.sql("SELECT count(*) FROM receipt"), "3")
                self.sql(cleanup)

    def test_unchanged_pending_actions_also_block_activation(self):
        self.sql("INSERT INTO lukas_aktionen (werkzeug,fingerabdruck) VALUES ('mail','x')")
        self.install(revision="c", live=True)
        before = self.tool.snapshot()
        self.install(ok=False, live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(self.tool.snapshot(), before)
        self.assertEqual(self.sql("SELECT count(*) FROM lukas_aktionen"), "1")

    def test_error_during_switch_restores_both_names(self):
        before = self.tool.snapshot()
        self.install(ok=False, fail="switch", live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(self.tool.snapshot(), before)
        self.assertEqual(self.sql("SELECT count(*) FROM receipt"), "3")
        self.assertEqual(self.sql("SELECT count(*) FROM pg_database WHERE datname LIKE 'lukas_archive_%'"), "0")

    def test_partial_restore_is_atomic_then_restores_exact_rows(self):
        backups = self.tool.home / "sicherungen"
        backup = next(backups.glob("*-update.sql.gz"))
        self.assertIn(b"pending", gzip.decompress(backup.read_bytes()))
        current = self.tool.snapshot()
        self.install(ok=False, fail="late", live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(current, self.tool.snapshot())
        self.assertEqual(self.sql("SELECT string_agg(label, ',' ORDER BY id) FROM receipt"),
                         "first,pending,later")
        self.install(live=True, LUKAS_ROLLBACK="1")
        self.assertEqual(self.sql("SELECT string_agg(label, ',' ORDER BY id) FROM receipt"),
                         "first,pending")
        self.assertEqual(self.sql("SELECT nextval('receipt_id_seq')"), "3")
        self.assertEqual(len((self.tool.root / "validated").read_text().splitlines()), 4)
        self.assertTrue(any(b"later" in gzip.decompress(p.read_bytes())
                            for p in backups.glob("*-vor-zurueck.sql.gz")))


if __name__ == "__main__":
    unittest.main()
