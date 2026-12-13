import { useEffect, useState } from "react";
const fmt = (n) => Number(n).toLocaleString("de-DE");
const date = (t) => (t ? new Date(t).toLocaleString("de-DE") : "Ohne Nachweis");
const labels = {
  teams: "Microsoft Teams",
  slack: "Slack",
  mail: "Mein Postfach",
  project: "ClickUp",
  meeting: "Fathom",
  computer: "Browserdienst",
};
const description = (p) =>
  p.action === "backup"
    ? "Eine verschlüsselte Kopie der PostgreSQL-Datenbank erstellen."
    : p.action === "drill"
      ? "Sicherung " +
        p.snapshot +
        " in einer neuen Prüfdatenbank wiederherstellen und die Prüfdatenbank anschließend löschen."
      : p.action === "pause"
        ? "Neue Modellaufrufe und den Start wartender Aufträge pausieren. Bereits laufende Anfragen können noch enden."
        : p.action === "resume"
          ? "Modellaufrufe und Warteschlange wieder freigeben."
          : p.action === "budget"
            ? p.agent +
              " · " +
              (p.tokens
                ? fmt(p.tokens) + " Tokens pro UTC-Monat"
                : "Monatslimit entfernen")
            : "Profil " +
              p.agent +
              " auf Version " +
              p.versionId +
              " zurücksetzen. Die Kontexte der zugewiesenen Personen werden gelöscht und offene Aufträge gestoppt.";
export function SystemPanel({ state, api, load }) {
  const [data, set] = useState(null),
    [error, fail] = useState(""),
    [answer, reply] = useState(""),
    [busy, work] = useState(false),
    [plan, preview] = useState(null),
    [access, show] = useState(null);
  useEffect(() => {
    if (plan)
      document
        .getElementById("sysconfirm")
        ?.scrollIntoView({ block: "center" });
  }, [plan]);
  async function task(fn) {
    if (busy) return;
    work(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e.message);
    } finally {
      work(false);
    }
  }
  const refresh = async () => set(await api("/api/system/status"));
  const ask = (question, local = false) =>
    task(async () => {
      reply("");
      const r = await api("/api/system/ask", { question, local });
      reply((r.model ? r.model + " · " : "") + r.answer);
    });
  const [probeStatus, checked] = useState("");
  const propose = (p) =>
    task(async () =>
      preview(await api("/api/system/change", { ...p, mode: "preview" })),
    );
  const options = state.catalog.map((a) => (
    <option key={a.id} value={a.id}>
      {a.title}
    </option>
  ));
  const used = (k) =>
    data.usage
      .filter((r) => r.agent === k)
      .reduce((s, r) => s + Number(r.monthly), 0);
  return (
    <details
      id="maintenance"
      onToggle={(e) => {
        if (e.currentTarget.open && !data) task(refresh);
      }}
    >
      <summary>System & Wartung</summary>
      <div className="sys">
        <div className="row between">
          <strong>Systemzustand</strong>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => task(refresh)}
          >
            Neu prüfen
          </button>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {data && (
          <>
            <p className="small">
              {date(data.checked)} · Version{" "}
              {data.release?.slice(0, 12) || "unbekannt"}
            </p>
            <div className="sysgrid">
              {[
                [
                  "Agenten",
                  data.control.paused ? "Pausiert" : "Laufzeit erreichbar",
                ],
                ["PostgreSQL", "Verbunden"],
                [
                  "Warteschlange",
                  data.jobs.running +
                    " aktiv · " +
                    data.jobs.queued +
                    " wartend",
                ],
                ["Datenbanksicherung", date(data.backups[0]?.created_at)],
                ...Object.entries(labels).map(([k, v]) => [
                  v,
                  data.configured[k]
                    ? "Eingerichtet · ungeprüft"
                    : "Nicht eingerichtet",
                ]),
              ].map(([label, value]) => (
                <div key={label}>
                  <span className="small">{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <p className="small">
              Freigegebene Modelle · {data.models.join(", ") || "Keine"}. Die
              Konfiguration bestätigt keine externe Verbindung.
            </p>
            <div className="row">
              {[
                ["mail", "IMAP prüfen"],
                ["mcp", "MCP prüfen"],
              ].map(([target, label]) => (
                <button
                  key={target}
                  disabled={busy}
                  className="secondary"
                  onClick={() =>
                    task(async () => {
                      checked("");
                      checked(
                        (await api("/api/system/probe", { target })).label,
                      );
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            {probeStatus && <p role="status">{probeStatus}</p>}
            <h3>Wartungsassistent</h3>
            <p>
              Die Schnellprüfung nutzt feste Regeln. Die optionale KI-Analyse
              sendet Frage, Betriebsleitfaden und Messwerte an den
              konfigurierten lokalen Modellserver. Keine Zugangsdaten eingeben.
            </p>
            <div className="row">
              {[
                "Teams prüfen",
                "Tokenverbrauch",
                "Letztes Backup",
                "Modell hinzufügen",
                "Agent konfigurieren",
              ].map((x) => (
                <button key={x} className="secondary" onClick={() => ask(x)}>
                  {x}
                </button>
              ))}
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                ask(
                  e.currentTarget.elements.question.value,
                  e.nativeEvent.submitter?.value === "local",
                );
              }}
            >
              <input
                required
                name="question"
                maxLength="500"
                aria-label="Systemfrage"
                placeholder="Warum steigt der Verbrauch?"
                autoComplete="off"
              />
              <button disabled={busy}>Prüfen</button>
              {data.models.some((x) => x.startsWith("local:")) && (
                <button
                  value="local"
                  className="secondary"
                  disabled={busy || data.control.paused}
                >
                  Mit lokaler KI erklären
                </button>
              )}
            </form>
            {answer && (
              <p className="entry" role="status">
                {answer}
              </p>
            )}
            {data.reviews && (
              <>
                <h3>Unabhängige Ergebnisprüfung</h3>
                <div className="entry">
                  <strong>
                    {!data.reviews.enabled
                      ? "Deaktiviert"
                      : !data.reviews.configured
                        ? "Prüfmodell fehlt"
                        : "Für komplexe Warteschlangenaufträge aktiviert"}
                  </strong>
                  <p>
                    Letzte 30 Tage · {fmt(data.reviews.accepted)} angenommen ·{" "}
                    {fmt(data.reviews.rejected)} abgelehnt
                  </p>
                  <p className="small">
                    {fmt(data.reviews.tokens)} Tokens für abgeschlossene
                    Prüfungen. Abgebrochene Modellanfragen können zusätzliche
                    Kosten verursachen.
                  </p>
                  {data.reviews.uncertain > 0 && (
                    <p role="status">
                      {fmt(data.reviews.uncertain)} Aufträge mit unklarem
                      Ausgang. Vor erneutem Start den bisherigen Verlauf prüfen.
                    </p>
                  )}
                </div>
              </>
            )}
            <h3>Verbrauch & Monatslimits</h3>
            <p className="small">
              Gemessene Ein- und Ausgabetokens der letzten 24 Stunden im
              Vergleich zum Vortag. Der Monat beginnt um 00 Uhr UTC.
            </p>
            {data.usage.length === 0 && (
              <p>Keine Verbrauchsbelege vorhanden.</p>
            )}
            {data.usage.map((r) => (
              <div className="entry" key={r.agent + r.operation}>
                <strong>
                  {r.agent} · {r.operation}
                </strong>
                <div>
                  {fmt(r.today)} Tokens · zuvor {fmt(r.previous)}
                  {r.missing > 0 ? " · Messung unvollständig" : ""}
                </div>
              </div>
            ))}
            {data.caps.map((c) => (
              <div key={c.agent}>
                {c.agent} · {fmt(used(c.agent))} von {fmt(c.tokens)} Tokens
                <progress max={Number(c.tokens)} value={used(c.agent)} />
              </div>
            ))}
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.target);
                propose({
                  action: "budget",
                  agent: f.get("agent"),
                  tokens: Number(f.get("tokens")),
                });
              }}
            >
              <select name="agent" aria-label="Budget für">
                <option value="maintenance">Wartungsassistent</option>
                {options}
              </select>
              <input
                name="tokens"
                type="number"
                min="0"
                max="1000000000"
                required
                placeholder="Tokens pro Monat"
                aria-label="Tokens pro Monat"
              />
              <button disabled={busy}>Limit prüfen</button>
            </form>
            <p className="small">
              0 entfernt das Limit. Ab Erreichen oder bei fehlenden Belegen
              sperrt es weitere Modellaufrufe. Laufende Anfragen können den Wert
              überschreiten.
            </p>
            <button
              className="secondary"
              onClick={() =>
                propose({ action: data.control.paused ? "resume" : "pause" })
              }
            >
              {data.control.paused
                ? "Betrieb fortsetzen"
                : "Modellaufrufe pausieren"}
            </button>
            <details>
              <summary>Profilversionen und Rückkehr</summary>
              {data.versions.length === 0 && (
                <p>Keine gespeicherten Profile.</p>
              )}
              {data.versions.map((v) => (
                <div className="entry" key={v.id}>
                  {v.agent} · v{v.id} · {date(v.created_at)}{" "}
                  <button
                    className="secondary"
                    onClick={() =>
                      propose({
                        action: "restoreProfile",
                        agent: v.agent,
                        versionId: v.id,
                      })
                    }
                  >
                    Rückkehr prüfen
                  </button>
                </div>
              ))}
            </details>
            {plan && (
              <div
                id="sysconfirm"
                className="sysconfirm"
                role="region"
                aria-label="Freigabe"
              >
                <strong>Änderung freigeben?</strong>
                <p>{description(plan.payload)}</p>
                <p>Gültig bis {date(plan.expires)}</p>
                <div className="row">
                  <button
                    disabled={busy}
                    onClick={() =>
                      task(async () => {
                        await api("/api/system/change", {
                          mode: "confirm",
                          id: plan.id,
                          confirm: true,
                        });
                        preview(null);
                        await refresh();
                        await load();
                      })
                    }
                  >
                    Jetzt freigeben
                  </button>
                  <button className="secondary" onClick={() => preview(null)}>
                    Verwerfen
                  </button>
                </div>
              </div>
            )}
            <details>
              <summary>Zugriff prüfen</summary>
              <form
                className="row"
                onChange={() => show(null)}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.target);
                  task(async () =>
                    show(
                      await api("/api/system/access", Object.fromEntries(f)),
                    ),
                  );
                }}
              >
                <select name="user" aria-label="Person">
                  {state.users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                <select name="agent" aria-label="Rolle">
                  {options}
                </select>
                <button>Prüfen</button>
              </form>
              {access && (
                <p>
                  {access.permitted
                    ? "Agent freigegeben. Gemeinsame Dokumente (max. 100): " +
                      (access.docs.map((d) => d.title).join(", ") || "keine")
                    : "Zugriff gesperrt."}
                </p>
              )}
            </details>
            <details>
              <summary>Datenbanksicherungen</summary>
              <p className="small">
                Letztes Signal des lokalen Sicherungsdienstes ·{" "}
                {date(data.control.backup_seen)}. Aufträge bleiben zehn Minuten
                gültig. Bis zur Ausführung angemeldet bleiben.
              </p>
              <button
                disabled={busy || !data.control.backup_ready}
                onClick={() => propose({ action: "backup" })}
              >
                Sicherung vorbereiten
              </button>
              {data.actions
                .filter((x) => x.task)
                .map((x) => (
                  <p key={x.applied}>
                    {date(x.applied)} ·{" "}
                    {x.payload.action === "backup"
                      ? "Sicherung"
                      : "Wiederherstellungsprobe"}{" "}
                    ·{" "}
                    {
                      {
                        queued: "wartet",
                        expired: "abgelaufen",
                        started: "gestartet, Ergebnis offen",
                        done: "abgeschlossen",
                        failed: "fehlgeschlagen",
                        uncertain: "Ausgang unklar",
                      }[x.task]
                    }
                  </p>
                ))}
              {!data.backups.length && (
                <p>Noch keine Sicherungen nachgewiesen.</p>
              )}
              {data.backups.map((b) => (
                <div key={b.id} className="entry">
                  Erstellt · {date(b.created_at)}
                  <br />
                  Integrität · {date(b.verified_at)}
                  <br />
                  Wiederherstellungsprobe · {date(b.restored_at)}
                  <button
                    className="secondary"
                    disabled={busy || !data.control.backup_ready}
                    onClick={() => propose({ action: "drill", snapshot: b.id })}
                  >
                    Wiederherstellung testen
                  </button>
                </div>
              ))}
            </details>
            <details>
              <summary>Letzte Freigaben</summary>
              {data.actions.map((a, i) => (
                <div className="entry" key={i}>
                  {date(a.applied)} · {description(a.payload)}
                </div>
              ))}
            </details>
          </>
        )}
      </div>
    </details>
  );
}
