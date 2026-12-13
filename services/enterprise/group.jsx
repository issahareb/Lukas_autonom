import { useState } from "react";
export function Group({ state, api, load }) {
  const roles = state.agents.filter((a) => a.knowledge);
  const [members, select] = useState([]),
    [busy, start] = useState(false),
    [result, set] = useState(null);
  if (roles.length < 2) return null;
  return (
    <details>
      <summary>Agenten-Gruppenchat</summary>
      <p>
        Wähle zwei bis vier Wissensrollen in der gewünschten Reihenfolge. Jede
        Runde beginnt ohne Einzelverläufe und nutzt nur gemeinsam freigegebene
        Quellen. Jede Antwort zählt als Auftrag.
      </p>
      <div className="row">
        {roles.map((a) => (
          <button
            type="button"
            key={a.id}
            aria-pressed={members.includes(a.id)}
            className={members.includes(a.id) ? "" : "secondary"}
            disabled={busy || (!members.includes(a.id) && members.length >= 4)}
            onClick={() =>
              select(
                members.includes(a.id)
                  ? members.filter((k) => k !== a.id)
                  : [...members, a.id],
              )
            }
          >
            {members.includes(a.id) ? members.indexOf(a.id) + 1 + ". " : ""}
            {a.title}
          </button>
        ))}
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const query = e.currentTarget.elements.query.value.trim();
          if (!query) return;
          start(true);
          set(null);
          try {
            set(await api("/api/group", { members, query }));
            await load();
          } catch (err) {
            set({ warning: err.message });
          } finally {
            start(false);
          }
        }}
      >
        <textarea
          required
          maxLength={2000}
          name="query"
          aria-label="Gruppenauftrag"
          placeholder="Welche Empfehlungen leitet ihr aus den Quellen ab?"
        />
        <button disabled={busy || members.length < 2}>
          {busy ? "Agenten arbeiten …" : "Runde starten"}
        </button>
      </form>
      <div aria-live="polite">
        {result?.replies?.map((r) => (
          <div key={r.agent} className="entry">
            <strong>
              {r.agent} · {r.model}
            </strong>
            <p>{r.answer}</p>
          </div>
        ))}
        {result?.warning && <p role="alert">{result.warning}</p>}
      </div>
    </details>
  );
}
