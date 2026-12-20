# Branches – gemeinsame Grundlage

Stand 17.12.2026. Gilt für alle, die am Repository arbeiten (Menschen, Claude, Codex, ChatGPT).

## Regel

- **`main` ist die einzige Grundlage.** Neue Arbeit beginnt auf einem frischen Branch von `main`
  und kommt per Pull Request zurück. Vor dem Start: `git fetch origin && git log -1 origin/main`.
- Ein Branch lebt so lange wie seine Aufgabe. Nach dem Merge wird er nicht weiterbenutzt.
- Vor jedem PR: `npm run typecheck` (enthält SPDX-Prüfung und UI-Tests) und `npm run codegen`
  ohne Diff in den generierten Ordnern.

## Offene Linien mit Inhalt, der noch nicht auf `main` ist

| Branch | Inhalt | Nächster Schritt |
|---|---|---|
| `claude/youthful-feynman-1wpewc` | Aufräumen (vps/, alte IDE-Konfiguration, Mockup-Sandbox, Graph), Lizenz AGPL mit SPDX-Prüfung, dieser Abgleich | PR nach `main` |
| `feat/docker-installer` (PR #91) | Docker-Image, Ein-Zeilen-Installer | Version statt `latest`, Token nicht ausgeben, Sicherung vor Update, dann mergen |
| `fix/werkzeug-ergebnisse-aufloesen` (PR #92) | Werkzeugergebnisse: IDs → Namen, keine ungefragten Felder (Prompt) | zusätzlich im Werkzeug erzwingen |
| `feat/modellwahl-dashboard` | Modellwahl je Aufgabe im Dashboard | Eigentümer klärt Stand, dann PR |
| `feature/enterprise-maintenance` | Entra-Login, kontrollierte Backups, Upgrade/Rollback, Nutzungsgrenzen | Entra-Login und Sicherung (`backup.mjs`) sind auf `services/enterprise` übertragen. Offen: freigegebene Updates/Rollback über Compose, Nutzungsgrenzen, Warteschlange. Die Linie hat ein eigenes Schema (`enterprise_workspace`, `enterprise_changes`) und wird nicht als Ganzes gemergt. |
| `feature/enterprise-runtime` | Vorstufe von `enterprise-maintenance` (in ihr enthalten) | mit obiger Linie erledigt |
| `enterprise-demo` | ältere Demo-Linie unter `services/enterprise-demo` (Teams-Adapter, Gruppenchats, Workflows) | einzelne Teile gezielt übernehmen, Rest archivieren |

## Alte Linien

Alle übrigen Branches (`codex/*`, `fix/*`, `feature/*` bis Anfang Dezember 2026) sind entweder
per Squash in `main` eingegangen oder überholt. Sie werden nicht weiterentwickelt. Wer etwas
daraus braucht, übernimmt es per Cherry-Pick auf einen neuen Branch von `main`.
