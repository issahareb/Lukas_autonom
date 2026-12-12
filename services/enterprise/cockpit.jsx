import { createRoot } from "react-dom/client";
import { LukasAvatar } from "../../artifacts/lukas-ui/src/components/lukas-avatar";

const root = createRoot(document.getElementById("cockpit"));
const avatar = createRoot(document.querySelector(".hero-avatar"));
const labels = {
  waiting_approval: "Freigabe ausstehend",
  queued: "In Warteschlange",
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
      {state.user.role === "owner" && agent && (
        <details>
          <summary>Agent konfigurieren · {agent}</summary>
          <Profile
            key={agent}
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
                <button onClick={() => perform(j.id, "pause")}>Pause</button>
              )}
              {j.state === "paused" && (
                <button onClick={() => perform(j.id, "resume")}>
                  Fortsetzen
                </button>
              )}
              {["queued", "paused", "running", "waiting_approval"].includes(
                j.state,
              ) && (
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
      {state.artifacts.length ? (
        state.artifacts.map((a) => (
          <button key={a.id} onClick={() => download(a)}>
            Screenshot · {a.run_id.slice(0, 8)}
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
        <textarea name="skill" maxLength={6000} defaultValue={p?.skill} />
      </label>
      <p>
        Änderungen löschen Gesprächskontexte, Ergebnisse und Screenshots im
        Workspace und stoppen alle offenen Aufträge.
      </p>
      <button disabled={!state.models.length}>Agent aktualisieren</button>
    </form>
  );
}
