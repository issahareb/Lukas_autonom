# Ubuntu-Auftrag für L.U.K.A.S. – 30 Tage synthetische Prüfung

[English](UBUNTU-30-DAYS.md) · [Prüfziele](FIT-REVIEW.de.md) · [Details der Zugriffstests](../../artifacts/api-server/bench/regression/README.md)

**An die Ubuntu-Codex-Sitzung.** Übernimm diesen Auftrag nur auf einem bereits verfügbaren getrennten Testsystem. Zusatzbudget 0 USD. Prüfe den vom Auftraggeber genannten vollständigen Git-Commit, zuerst mit einem Kurztest. Starte den Dauerlauf einmalig nach bestandener Vorprüfung. Ein gestarteter Prozess allein ist kein Erfolg.

## Vorbedingungen

1. Keine Änderungen an Produktivdiensten, Produktcode, Firewall, AppArmor oder Freigaberegeln. Keine neuen Ressourcen buchen. Keine Kundendaten, echten Backups, Schlüssel, Modellaufrufe, externen Aktionen oder Benchmarks. Bei gemeinsam genutztem Produktionsserver, fehlender Freigabe zur Kontoeinrichtung oder unklarer Trennung mit `HOLD` und Grund stoppen.
2. Prüfe Ubuntu 24.04 mit systemd, Bash 5.2, Node 24, npm, Git und PostgreSQL 16 inklusive Client unter `/usr/lib/postgresql/16/bin`. Plane mindestens 10 GiB freien Platz nach dem Build und ausreichend Reserve für 6 GiB RAM und drei CPU-Kerne ein. Überwache freien Speicher. Keine geplanten Unterbrechungen oder parallel laufenden Lasttests. Sicherheitsupdates niemals für diesen Test verzögern.
3. Verwende ein eigenes unprivilegiertes Systemkonto `lukas-review` ohne Login, Gruppenrechte, sudo oder Schlüssel. Lege nur auf dem freigegebenen Testsystem bei Bedarf ein frisches Konto und die leeren Verzeichnisse `/srv/lukas-review` und `/srv/lukas-review/evidence` für dieses Konto mit Modus 0700 an. Nichts Vorhandenes überschreiben. Der Administrator startet die isolierte Unit. Das Konto benötigt keine Administratorrechte. Im Beispiel ist die aufrufende Administratorshell berechtigt, die Verzeichnisse zu betreten.
4. Übernimm `REV` aus der gesonderten Übergabe. Vergleiche diese Anleitung und die Startdateien mit dem festgeschriebenen Stand. Nur der Bezug des öffentlichen Codes und der festgeschriebenen Pakete benötigt Internet. Bei Abweichungen, unzureichender Isolation oder anderen Agenten im Testverzeichnis abbrechen.

## Ausführung

In einer eigenen Administratorshell mit gesetzter Variable `REV` ausführen. Die drei PostgreSQL-Cluster verwenden nur Loopback in einem privaten Netzwerk. PostgreSQL-Administratoren haben ausschließlich dort Rechte. Kein Zugang zur laufenden Anwendung ist erforderlich.

```bash
set -euo pipefail
umask 077
: "${REV:?Set the 40-character revision supplied by the owner}"
[[ $REV =~ ^[a-f0-9]{40}$ ]]
root=/srv/lukas-review
src=$root/source
logs=$root/evidence
bin=/usr/local/bin:/usr/bin:/bin
as_reviewer() {
  sudo -u lukas-review /usr/bin/env -i HOME="$root" PATH="$bin" TZ=UTC LANG=C.UTF-8 GIT_TERMINAL_PROMPT=0 "$@"
}
as_reviewer git clone --no-checkout https://github.com/issahareb/Lukas_autonom.git "$src"
cd "$src"
as_reviewer git checkout --detach "$REV"
test "$(as_reviewer git rev-parse HEAD)" = "$REV"
as_reviewer git status --porcelain
as_reviewer sha256sum package-lock.json scripts/ubuntu-readiness.sh scripts/verify-readiness.mjs
as_reviewer node --version
as_reviewer npm ci --ignore-scripts --no-audit --no-fund
as_reviewer npm run typecheck:libs
as_reviewer node services/enterprise/build.mjs
as_reviewer bash -c 'cd artifacts/api-server && node build.mjs'
test -z "$(as_reviewer git status --porcelain)"
run_review() {
  local mode=$1
  shift
  sudo systemd-run "$@" --unit="lukas-review-$mode-${REV:0:12}" --service-type=exec \
    --uid=lukas-review --working-directory="$src" \
    -p PrivateNetwork=yes -p PrivateTmp=yes -p NoNewPrivileges=yes \
    -p ProtectSystem=strict -p ProtectHome=yes -p PrivateDevices=yes \
    -p ProtectKernelTunables=yes -p ProtectControlGroups=yes -p RestrictSUIDSGID=yes \
    -p ReadWritePaths="$logs" -p KillMode=control-group -p Restart=no \
    -p UMask=0077 -p MemoryMax=6G -p CPUQuota=300% -p TasksMax=512 \
    /usr/bin/env -i HOME="$root" PATH="$bin" TZ=UTC LANG=C.UTF-8 GIT_OPTIONAL_LOCKS=0 \
    /bin/bash scripts/ubuntu-readiness.sh "$mode" "$logs/$mode" "$REV"
}
run_review smoke --wait
as_reviewer bash -c 'cd "$1" && sha256sum -c SHA256SUMS && grep -q "\"result\":\"PASS\"" status.json' _ "$logs/smoke"
run_review month
sudo systemctl is-active "lukas-review-month-${REV:0:12}"
```

## Übergabe und Abschluss

- Sofort den Commit, Hashes, Versionen, Ergebnis des Kurztests, Unit-Namen, Startzeit in UTC, erwartetes Ende und nächsten Kontrollpunkt melden. Prüfe nach dem Start, dass `month/status.json` den Status `RUNNING` enthält und erste Stichproben vorliegen. Die Unit bleibt nach dem Trennen der Sitzung aktiv. Ein Neustart des Servers unterbricht den Nachweis.
- Die Simulation prüft stündlich die Dokumentrechte von 50 Beschäftigten in fünf Gruppen, Kontosperren, veraltete Änderungen und tägliche Prozessneustarts. 721 Stichproben einschließlich Stunde null. Der Lerntest misst 100 Korrekturen mit Kontrollgruppe, Neustart, Tag 7, Tag 30 und Pausierung. Drei Zugriffstests laufen 2.592.600 Sekunden und müssen mindestens 2.592.000 Sekunden gemeinsame Beobachtung belegen. Die Wiederherstellung erfolgt zwischen zwei lokalen Testclustern.
- Kontrolliere bei Tag 7 und Tag 30 den Dienststatus, den freien Speicher und die letzten vollständigen Messungen. Bei Fehlern, Lücken oder Abbruch `INCOMPLETE` melden. Bei Gefährdung anderer Dienste nur die eigene Unit stoppen. Keine Teilstücke verbinden, Zeit verstellen, automatisch neu starten oder Fehler herausfiltern.
- Nach regulärem Ende im selben Quellverzeichnis die Variablen und die Hilfsfunktion von oben bei Bedarf neu setzen. Den Startblock nicht erneut ausführen.

```bash
mode=month
as_reviewer bash -c 'cd "$1" && sha256sum -c SHA256SUMS && cat status.json recovery.json' _ "$logs/$mode"
as_reviewer node scripts/verify-readiness.mjs "$logs/$mode" month
as_reviewer node artifacts/api-server/bench/regression/soak-review.mjs "$logs/$mode/access" 2592000 --require-common 2592000
```

Nur bei Exitcode 0 der Unit, passendem Commit, `PASS`, allen Zeitpunkten und erfolgreichen Gegenprüfungen als abgeschlossen melden. Prüfsummen erkennen Änderungen, beweisen keine unabhängige Urheberschaft. Für die Übergabe nur geprüfte aggregierte Zahlen, Abweichungen, Zeitangaben, Commit und Prüfsummen verwenden. Keine Protokolle oder Datenbankdateien aus `private.*` hochladen. Protokolle vor Ort geschützt aufbewahren. Keine Veröffentlichung und kein Deployment.
