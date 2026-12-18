// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
async function openOperations() {
  const box = $("maintenance");
  box.replaceChildren();
  const { latest, flows, system: s } = await api("/api/operations");
  const grid = add(box, "div", undefined, "grid");
  entry(grid, "Agent Runtime", s.runtime + " · " + s.release);
  entry(grid, "PostgreSQL", s.postgres);
  entry(grid, "Microsoft Teams", s.teams);
  entry(
    grid,
    uiText("KI-Modelle"),
    s.models.map((m) => m.split(":").pop()).join(" · "),
  );
  add(box, "h3", uiText("Systemassistent"));
  add(
    box,
    "p",
    uiText("Nur lesend · Eigene Messwerte der letzten 24 Stunden · Eine Anfrage pro Diagnose"),
    "small",
  );
  const question = add(box, "textarea");
  question.placeholder = uiText("Wie hoch war mein Tokenverbrauch?");
  question.maxLength = 1200;
  const row = add(box, "div", undefined, "row");
  for (const [name, q] of [
    [uiText("Verbrauch"), uiText("Welche Agenten verbrauchen die meisten Tokens?")],
    [uiText("Verbindungen"), uiText("Warum funktioniert meine Teams-Anbindung nicht?")],
    [uiText("Modelle"), uiText("Wie wechsle ich das Modell?")],
  ])
    button(
      row,
      name,
      () => {
        question.value = q;
      },
      true,
    );
  const answer = add(box, "p");
  answer.setAttribute("role", "status");
  button(box, uiText("System prüfen"), async () => {
    answer.textContent = uiText("Analysiere …");
    try {
      const r = await api("/api/diagnose", { query: question.value });
      answer.textContent = r.model + " · " + r.answer;
    } catch (e) {
      answer.textContent = e.message;
    }
  });
  if (s.restart)
    button(
      box,
      uiText("Runtime neu starten"),
      async () => {
        const { nonce } = await api("/api/restart", { preview: true });
        if (
          !confirm(
            uiText("Runtime jetzt neu starten? Die Demo ist kurz nicht erreichbar. Laufende Aufträge verhindern den Neustart."),
          )
        )
          return;
        await api("/api/restart", { nonce });
        answer.textContent = uiText("Neustart freigegeben …");
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          if (
            await api("/api/operations").then(
              () => true,
              () => false,
            )
          ) {
            answer.textContent = uiText("Runtime wieder erreichbar.");
            return;
          }
        }
        answer.textContent = uiText("Neustart noch nicht bestätigt.");
      },
      true,
    );
  const builder = $("flowBuilder");
  empty(builder);
  add(builder, "h3", uiText("Workflow-Builder"));
  add(
    builder,
    "p",
    uiText("Wähle zwei bis vier Agenten. Jeder erhält die vorherigen Ergebnisse. Jeder Schritt und die unabhängige Prüfung zählen je als Auftrag. Die ausgewählten Modelle erhalten die bisherigen Beiträge. Ein anderes enthaltenes OpenAI-Modell erhält für die Prüfung Auftrag, Antworten und Quellenbelege."),
    "small",
  );
  const presets = add(builder, "div", undefined, "row");
  const name = add(builder, "input");
  name.maxLength = 60;
  name.placeholder = uiText("Name des Ablaufs");
  const choices = add(builder, "div", undefined, "row");
  const sequence = add(builder, "div", undefined, "list");
  let members = [];
  const draw = () => {
    empty(sequence);
    empty(choices);
    for (const a of state.agents.filter(
      (a) => connected(a.id) && !members.includes(a.id),
    )) {
      button(
        choices,
        "+ " + uiText(a.title),
        () => {
          members.push(a.id);
          draw();
        },
        true,
      ).disabled = members.length >= 4;
    }
    members.forEach((k, i) => {
      const item = add(sequence, "div", undefined, "entry row");
      add(item, "strong", i + 1 + " · " + title(k));
      if (i)
        button(
          item,
          uiText("Nach oben"),
          () => {
            [members[i - 1], members[i]] = [k, members[i - 1]];
            draw();
          },
          true,
        );
      button(
        item,
        uiText("Entfernen"),
        () => {
          members.splice(i, 1);
          draw();
        },
        true,
      );
    });
  };
  draw();
  const query = add(builder, "textarea");
  query.placeholder = uiText("Auftrag für diesen Durchlauf");
  query.maxLength = 2000;
  // Selection only. The operator supplies the subject and starts the usual
  // permission-checked, metered workflow with its independent review.
  for (const [label, ids, task] of [
    [uiText("Rechnungseingang"), ["knowledge", "analyst", "writer"],
      uiText("Prüfe die freigegebene Rechnung anhand der angegebenen Dokument-ID. Nenne Nummer, Lieferant, Betrag, Währung und Fälligkeit mit Quellen. Prüfe Summen und mögliche Duplikate im verfügbaren Bestand. Fehlende Belege und Abweichungen zur menschlichen Prüfung kennzeichnen. Keine Buchung oder Zahlung.")],
    [uiText("Kundenanfrage"), ["knowledge", "analyst", "writer"],
      uiText("Erstelle aus der freigegebenen Kundenanfrage und den gültigen Konditionen einen Antwortentwurf mit Quellen und offenen Fragen. Kennzeichne ihn zur menschlichen Freigabe. Kein Versand und keine Zusagen.")],
    [uiText("Angebotsentwurf"), ["knowledge", "analyst", "writer"],
      uiText("Vergleiche die freigegebene Anfrage mit belegten Leistungen und Preisen. Erstelle einen Angebotsentwurf mit Mengen, Preisen, Quellen, Annahmen und offenen Fragen zur Freigabe. Kein Versand und keine erfundenen Konditionen.")]
  ]) {
    if (!ids.every(id => state.agents.some(a => a.id === id) && connected(id))) continue;
    button(presets, label, () => {
      if ((query.value.trim() || name.value.trim() || members.length) && !confirm(uiText("Aktuellen Entwurf ersetzen?"))) return;
      members = [...ids];
      name.value = label;
      query.value = task + uiText("\nDokument-ID oder Referenz: ");
      draw();
      query.focus();
    }, true);
  }
  const actions = add(builder, "div", undefined, "row");
  const output = add(builder, "div", undefined, "entry");
  output.setAttribute("role", "status");
  output.hidden = true;
  async function watch(r) {
    output.hidden = false;
    for (let i = 0; i < 240 && ["pending", "busy"].includes(r.state); i++) {
      output.textContent =
        uiText("Abgeschlossen · ") +
        (r.step || 0) +
        uiText(" Schritte. ") +
        (r.total === r.step ? uiText("Ergebnis wird geprüft …") : uiText("Agenten arbeiten …"));
      await new Promise((resolve) => setTimeout(resolve, 750));
      if (!output.isConnected || !token) return;
      r = await api("/api/flows", { action: "status", id: r.id });
    }
    output.textContent = r.answer
      ? uiText("Geprüft mit ") + r.reviewer + "\n\n" + r.answer
      : uiError(r.error) || uiText("Noch in Bearbeitung. Öffne den Bereich später erneut.");
  }
  if (latest)
    void watch(latest).catch((e) => {
      output.textContent = e.message;
    });
  const saved = add(builder, "div", undefined, "list");
  const save = async () => {
    const n = name.value.trim();
    const old = flows.find((f) => f.name === n);
    if (
      old &&
      old.members.join() !== members.join() &&
      !confirm(uiText("Gespeicherten Ablauf überschreiben?"))
    )
      return;
    const selection = members.slice();
    await api("/api/flows", { action: "save", name: n, members: selection });
    if (old) old.members = selection;
    else flows.push({ name: n, members: selection });
    list();
    return n;
  };
  button(actions, uiText("Speichern"), save, true);
  button(actions, uiText("Speichern & starten"), async () => {
    if (!query.value.trim()) throw Error(uiText("Bitte Auftrag eingeben."));
    // A saved template may have been created in either language.
    const reference = "Dokument-ID oder Referenz:";
    if ([reference, enterpriseEnglish[reference]].some(label => query.value.trimEnd().endsWith(label)))
      throw Error(uiText("Bitte Dokument-ID oder Referenz ergänzen."));
    const n = await save();
    if (!n) return;
    output.hidden = false;
    output.textContent = uiText("Agenten arbeiten …");
    try {
      const r = await api("/api/flows", {
        action: "run",
        name: n,
        query: query.value,
      });
      await watch(r);
      await load();
    } catch (e) {
      output.textContent = e.message;
    }
  });
  function list() {
    empty(saved);
    for (const f of flows) {
      const d = entry(saved, f.name, f.members.map(title).join(" → "));
      button(
        d,
        uiText("Laden"),
        () => {
          name.value = f.name;
          members = f.members.slice();
          draw();
        },
        true,
      );
      button(
        d,
        uiText("Löschen"),
        async () => {
          if (confirm(uiText("Ablauf löschen?"))) {
            await api("/api/flows", { action: "delete", name: f.name });
            flows.splice(flows.indexOf(f), 1);
            list();
          }
        },
        true,
      );
    }
  }
  list();
}
