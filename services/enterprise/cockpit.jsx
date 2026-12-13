import { Group } from "./group";
import { SystemPanel } from "./system";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { LukasAvatar } from "../../artifacts/lukas-ui/src/components/lukas-avatar";

const root = createRoot(document.getElementById("cockpit"));
const avatar = createRoot(document.querySelector(".hero-avatar"));
const labels = {
  waiting_approval: "Freigabe ausstehend",
  queued: "In Warteschlange",
  retry_at: "Wartet auf freien Platz",
  running: "In Arbeit",
  paused: "Pausiert",
  canceled: "Abgebrochen",
  blocked: "Blockiert",
  uncertain: "Ausgang unklar · vor Wiederholung prüfen",
  failed: "Fehlgeschlagen",
  completed: "Abgeschlossen",
};
export function renderCockpit({ state, agent, act, api, load }) {
  const perform = (id, action) =>
    act(async () => {
      await api("/api/control", { id, action });
      await load();
    });
  const download = ({ id, kind }) =>
    act(async () => {
      const r = await api("/api/artifact", { id });
      const a = document.createElement("a");
      a.download = id + ".jpg";
      a.href = "data:" + kind + ";base64," + r.body;
      a.click();
    });
  avatar.render(
    <LukasAvatar
      className="robot"
      mood={state.jobs.some((j) => j.state === "running") ? "thinking" : "idle"}
    />,
  );
  root.render(
    <>
      <Group
        key={state.user.id + ":" + state.user.policyVersion}
        state={state}
        api={api}
        load={load}
      />
      {state.user.role === "owner" && (
        <SystemPanel key={state.user.id} {...{ state, api, load }} />
      )}
      {state.user.role === "owner" && agent && (
        <details>
          <summary>Agent konfigurieren · {agent}</summary>
          <Profile
            key={
              agent +
              JSON.stringify(state.profiles.find((row) => row.id === agent))
            }
            agent={agent}
            state={state}
            save={(data) =>
              act(async () => {
                await api("/api/agents", data);
                await load();
              })
            }
          />
        </details>
      )}
      {state.draftsEnabled && (
        <Drafts key={state.user.id} {...{ state, act, api, load }} />
      )}
      <Files
        key={state.user.id}
        state={state}
        act={act}
        api={api}
        load={load}
      />
      <details>
        <summary>Quellenbelege ({state.citations.length})</summary>
        {state.citations.map((c) => (
          <p key={[c.run_id, c.source, c.agent, c.revision].join("/")}>
            {c.run_id.slice(0, 8)} · {c.agent} · {c.source} · v{c.revision}
          </p>
        ))}
      </details>
      <h3>Geplante Aufträge</h3>
      <p>
        Der Auftrag aus dem Chat läuft zum gewählten Zeitpunkt mit den dann
        gültigen Rechten. Freigabeänderungen stoppen offene Aufträge.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.target);
          act(async () => {
            const query = document.getElementById("prompt").value.trim();
            if (!query || !agent)
              throw Error("Bitte Agent und Auftrag im Chat angeben.");
            const date = (key) =>
              data.get(key) ? new Date(data.get(key)).toISOString() : undefined;
            await api("/api/jobs", {
              requestId: crypto.randomUUID(),
              agent,
              query,
              model: document.getElementById("model").value,
              due: date("due"),
              deadline: date("deadline"),
              criterion: data.get("criterion") || null,
              approval: data.has("approval"),
              repeatMinutes: Number(data.get("repeat")) || null,
              priority: Number(data.get("priority")),
              dependency: data.get("dependency"),
            });
            await load();
          });
        }}
      >
        <div className="grid">
          <label>
            Start · leer für sofort
            <input type="datetime-local" name="due" />
          </label>
          <label>
            Frist
            <input type="datetime-local" name="deadline" />
          </label>
          <label>
            Wiederholen
            <select name="repeat">
              <option value="">Einmal</option>
              <option value="60">Stündlich</option>
              <option value="1440">Täglich</option>
              <option value="10080">Wöchentlich</option>
            </select>
          </label>
          <label>
            Priorität
            <select name="priority">
              <option value="0">Normal</option>
              <option value="2">Hoch</option>
            </select>
          </label>
          <label>
            Erfolgsbeleg
            <select name="criterion">
              <option value="">Antwort</option>
              <option value="source">Quellabfrage</option>
              <option value="screenshot">Screenshot</option>
            </select>
          </label>
          <label className="check">
            <input name="approval" type="checkbox" /> Jeden Start persönlich
            bestätigen
          </label>
          <label>
            Voraussetzung
            <select name="dependency">
              <option value="">Keine</option>
              {state.jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.query.slice(0, 40)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button disabled={!agent || !state.models.length}>
          Auftrag einplanen
        </button>
      </form>
      <div className="scroll" aria-live="polite">
        {!state.jobs.length && <p>Noch keine geplanten Aufträge.</p>}
        {state.jobs.map((j) => (
          <article key={j.id} className="entry">
            <strong>
              {j.agent} · {labels[j.state]}
            </strong>
            <div>{j.query}</div>
            <small>
              {new Date(j.due).toLocaleString("de-DE")} · {j.channel}
              {j.repeat_minutes ? " · alle " + j.repeat_minutes + " min" : ""}
            </small>
            {j.result && <p>{j.result}</p>}
            <div className="row">
              {j.state === "waiting_approval" && (
                <button onClick={() => perform(j.id, "approve")}>
                  Start freigeben
                </button>
              )}
              {j.state === "queued" && (
                <button onClick={() => perform(j.id, "now")}>
                  Jetzt starten
                </button>
              )}
              {j.state === "queued" && (
                <button onClick={() => perform(j.id, "pause")}>Pause</button>
              )}
              {j.state === "paused" && (
                <button onClick={() => perform(j.id, "resume")}>
                  Fortsetzen
                </button>
              )}
              {[
                "queued",
                "paused",
                "running",
                "waiting_approval",
                "retry_at",
              ].includes(j.state) && (
                <button
                  className="secondary"
                  onClick={() => perform(j.id, "cancel")}
                >
                  Abbrechen
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      <h3>Computer</h3>
      {state.forms
        .filter((f) => !state.receipts.some((r) => r.grant_id === f.id))
        .map((f) => (
          <details key={f.id}>
            <summary>{f.purpose}</summary>
            <p>
              Einmalige Freigabe bis{" "}
              {new Date(f.expires).toLocaleString("de-DE")} · Ziel {f.endpoint}
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const values = Object.fromEntries(new FormData(e.target));
                act(async () => {
                  if (
                    !confirm(
                      f.purpose +
                        "\nJetzt an " +
                        f.endpoint +
                        " senden?\n" +
                        Object.entries(values)
                          .map(([k, v]) => k + ": " + v)
                          .join("\n"),
                    )
                  )
                    return;
                  try {
                    await api("/api/forms", {
                      id: f.id,
                      confirm: true,
                      values,
                    });
                  } finally {
                    await load();
                  }
                });
              }}
            >
              {f.fields.map((k) => (
                <label key={k}>
                  {k}
                  <input name={k} required maxLength={500} autoComplete="off" />
                </label>
              ))}
              <button>Eingaben und Ziel prüfen</button>
            </form>
          </details>
        ))}
      {state.receipts.map((r) => (
        <p key={r.grant_id}>
          {r.grant_id} ·{" "}
          {r.status === "confirmed"
            ? "Bestätigt · HTTP " + r.http_status
            : "Ausgang unklar · Ziel prüfen"}
        </p>
      ))}
      {state.artifacts.length ? (
        state.artifacts.map((a) => (
          <button key={a.id} onClick={() => download(a)}>
            Screenshot ·{" "}
            {a.run_id?.slice(0, 8) ??
              state.receipts.find((r) => r.artifact === a.id)?.grant_id}
          </button>
        ))
      ) : (
        <p>Keine persönlichen Screenshots verfügbar.</p>
      )}
      <details>
        <summary>Modell- und Werkzeugaufrufe ({state.steps.length})</summary>
        <div className="scroll">
          {state.steps.map((s) => (
            <div key={s.id} className="entry">
              {s.run_id.slice(0, 8)} · {s.agent} · {s.operation} · {s.status}{" "}
              {s.usage && (
                <small>
                  Ein {s.usage.rein} · Aus {s.usage.raus} · Cache gelesen{" "}
                  {s.usage.cacheRead} / geschrieben {s.usage.cacheWrite}
                </small>
              )}
            </div>
          ))}
        </div>
      </details>
    </>,
  );
}

function Profile({ state, agent, save }) {
  const p = state.profiles.find((row) => row.id === agent);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.target);
        save({
          id: agent,
          instruction: data.get("instruction"),
          models: data.getAll("models"),
          rounds: Number(data.get("rounds")),
          automation: data.has("automate"),
          skill: data.get("skill"),
        });
      }}
    >
      <label>
        Zusätzliche Anweisung
        <textarea
          name="instruction"
          defaultValue={p?.instruction}
          maxLength={3000}
        />
      </label>
      <fieldset>
        <legend>Erlaubte Modelle</legend>
        {state.models.map((m) => (
          <label key={m} className="check">
            <input
              name="models"
              value={m}
              type="checkbox"
              defaultChecked={!p || p.models.includes(m)}
            />
            {m}
          </label>
        ))}
      </fieldset>
      <label>
        Maximale Modellrunden
        <input
          type="number"
          name="rounds"
          min={1}
          max={state.limits.maxModelRounds}
          defaultValue={p?.rounds ?? state.limits.maxModelRounds}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          defaultChecked={p?.automation ?? true}
          name="automate"
        />{" "}
        Geplante Arbeit erlauben
      </label>
      <label>
        Geprüfte SKILL.md einfügen · nur Text mit name und description im
        YAML-Kopf
        <input
          type="file"
          accept=".md,text/markdown"
          aria-label="SKILL.md laden"
          onChange={async (e) => {
            const el = e.target,
              file = el.files[0];
            if (!file) return;
            if (file.size > 24000 || !file.name.toLowerCase().endsWith(".md"))
              return alert("Bitte eine kleine Markdown-Datei wählen.");
            const content = await file.text();
            if (content.length > 6000) return alert("Maximal 6000 Zeichen.");
            if (el.form) el.form.elements.skill.value = content;
          }}
        />
        <textarea name="skill" maxLength={6000} defaultValue={p?.skill} />
      </label>
      <p>
        Änderungen setzen die Kontexte der zugewiesenen Personen zurück und
        stoppen ihre offenen Aufträge.
      </p>
      <button disabled={!state.models.length}>Agent aktualisieren</button>
    </form>
  );
}

function Files({ state, act, api, load }) {
  const blank = { path: "", content: "", agents: [] };
  const [draft, setDraft] = useState(blank);
  const update = (values) => setDraft((old) => ({ ...old, ...values }));
  const save = (remove) =>
    act(async () => {
      if (remove && !confirm("Persönliche Datei löschen?")) return;
      await api("/api/files", { ...draft, remove });
      setDraft(blank);
      await load();
    });
  function download() {
    const link = document.createElement("a");
    link.download = draft.path.split("/").pop();
    link.href = URL.createObjectURL(
      new Blob([draft.content], { type: "text/plain;charset=utf-8" }),
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <details>
      <summary>
        Persönliche Dateien und Gedächtnis ({state.files.length})
      </summary>
      <p>
        Nur du siehst diese Dateien. Ausgewählte Agenten können sie in deinen
        Aufträgen durchsuchen und Treffer an das gewählte Modell weitergeben.
      </p>
      <div className="row">
        <button onClick={() => setDraft(blank)}>Neu</button>
        {state.files.map((f) => (
          <button
            key={f.id}
            className="secondary"
            onClick={() =>
              act(async () =>
                setDraft(await api("/api/files", { id: f.id, read: true })),
              )
            }
          >
            {f.path} · v{f.revision}
          </button>
        ))}
      </div>
      <label>
        Dateipfad
        <input
          value={draft.path}
          onChange={(e) => update({ path: e.target.value })}
          placeholder="Notizen/Briefing.md"
          maxLength={240}
        />
      </label>
      <label>
        Inhalt
        <textarea
          value={draft.content}
          onChange={(e) => update({ content: e.target.value })}
          rows={8}
        />
      </label>
      <fieldset>
        <legend>Für meine Agenten freigeben</legend>
        {state.agents
          .filter((a) => a.knowledge)
          .map((a) => (
            <label key={a.id} className="check">
              <input
                type="checkbox"
                checked={draft.agents.includes(a.id)}
                onChange={(e) =>
                  update({
                    agents: e.target.checked
                      ? [...draft.agents, a.id]
                      : draft.agents.filter((x) => x !== a.id),
                  })
                }
              />
              {a.title}
            </label>
          ))}
      </fieldset>
      <div className="row">
        <button disabled={!draft.path} onClick={() => save(false)}>
          Datei speichern
        </button>
        <button className="secondary" disabled={!draft.path} onClick={download}>
          Herunterladen
        </button>
        {draft.id && (
          <button className="secondary" onClick={() => save(true)}>
            Löschen
          </button>
        )}
      </div>
    </details>
  );
}

function Drafts({ state, act, api, load }) {
  const [id, setId] = useState(() => crypto.randomUUID());
  return (
    <details>
      <summary>Im persönlichen Postfach als Entwurf speichern</summary>
      <p>
        Prüfe den Text vor der Freigabe. Der Entwurf enthält keinen Empfänger.
        L.U.K.A.S. versendet ihn nicht.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          act(async () => {
            if (
              !confirm(
                "Diesen Text jetzt im Entwurfsordner deines Mailkontos ablegen?",
              )
            )
              return;
            await api("/api/drafts", {
              requestId: id,
              confirm: true,
              subject: data.get("subject"),
              content: data.get("content"),
            });
            form.reset();
            setId(crypto.randomUUID());
            await load();
          });
        }}
      >
        <label>
          Betreff
          <input name="subject" required maxLength={200} />
        </label>
        <label>
          Entwurf
          <textarea name="content" required maxLength={40000} rows={7} />
        </label>
        <button>Entwurf prüfen und ablegen</button>
      </form>
      {state.drafts.map((d) => (
        <p key={d.request_id}>
          {new Date(d.created_at).toLocaleString("de-DE")} ·{" "}
          {d.status === "saved"
            ? "Gespeichert"
            : "Ausgang unklar, Postfach prüfen"}
        </p>
      ))}
    </details>
  );
}
