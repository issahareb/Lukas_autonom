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
    uiText("AI models"),
    s.models.map((m) => m.split(":").pop()).join(" · "),
  );
  add(box, "h3", uiText("System assistant"));
  add(
    box,
    "p",
    uiText("Read-only · Your last 24 hours of usage · One request per check"),
    "small",
  );
  const question = add(box, "textarea");
  question.placeholder = uiText("How many tokens did I use?");
  question.maxLength = 1200;
  const row = add(box, "div", undefined, "row");
  for (const [name, q] of [
    [uiText("Usage"), uiText("Which agents use the most tokens?")],
    [uiText("Connections"), uiText("Why is my Teams connection failing?")],
    [uiText("Models"), uiText("How do I change models?")],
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
  button(box, uiText("Check system"), async () => {
    answer.textContent = uiText("Analyzing…");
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
      uiText("Restart service"),
      async () => {
        const { nonce } = await api("/api/restart", { preview: true });
        if (
          !confirm(
            uiText("Restart the service now? The demo will briefly go offline. A restart is blocked while tasks are running."),
          )
        )
          return;
        await api("/api/restart", { nonce });
        answer.textContent = uiText("Restart approved…");
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          if (
            await api("/api/operations").then(
              () => true,
              () => false,
            )
          ) {
            answer.textContent = uiText("Service is back online.");
            return;
          }
        }
        answer.textContent = uiText("Restart still unconfirmed.");
      },
      true,
    );
  const builder = $("flowBuilder");
  empty(builder);
  add(builder, "h3", uiText("Workflow builder"));
  add(
    builder,
    "p",
    uiText("Choose two to four agents. Each receives previous results. Each step and the independent review count as one task each. The selected models receive earlier contributions. A separate included OpenAI model receives the task, answers and supporting sources for review."),
    "small",
  );
  const presets = add(builder, "div", undefined, "row");
  const name = add(builder, "input");
  name.maxLength = 60;
  name.placeholder = uiText("Workflow name");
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
          uiText("Move up"),
          () => {
            [members[i - 1], members[i]] = [k, members[i - 1]];
            draw();
          },
          true,
        );
      button(
        item,
        uiText("Remove"),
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
  query.placeholder = uiText("Task for this run");
  query.maxLength = 2000;
  // Selection only. The operator supplies the subject and starts the usual
  // permission-checked, metered workflow with its independent review.
  for (const [label, ids, task] of [
    [uiText("Incoming invoice"), ["knowledge", "analyst", "writer"],
      uiText("Check the approved invoice using its document ID. Cite sources for the number, supplier, amount, currency and due date. Verify totals and look for duplicates in the available records. Flag missing evidence and discrepancies for human review. Do not book or pay anything.")],
    [uiText("Customer inquiry"), ["knowledge", "analyst", "writer"],
      uiText("Draft a reply using the approved customer inquiry and current terms. Include sources and open questions. Mark the draft for human approval. Do not send it or make commitments.")],
    [uiText("Draft quote"), ["knowledge", "analyst", "writer"],
      uiText("Compare the approved request against documented services and prices. Draft a quote with quantities, prices, sources, assumptions and open questions for review. Do not send the quote or invent terms.")]
  ]) {
    if (!ids.every(id => state.agents.some(a => a.id === id) && connected(id))) continue;
    button(presets, label, () => {
      if ((query.value.trim() || name.value.trim() || members.length) && !confirm(uiText("Replace the current draft?"))) return;
      members = [...ids];
      name.value = label;
      query.value = task + uiText("\nDocument ID or reference: ");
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
        uiText("Complete · ") +
        (r.step || 0) +
        uiText(" steps. ") +
        (r.total === r.step ? uiText("Reviewing result…") : uiText("Agents are working…"));
      await new Promise((resolve) => setTimeout(resolve, 750));
      if (!output.isConnected || !token) return;
      r = await api("/api/flows", { action: "status", id: r.id });
    }
    output.textContent = r.answer
      ? uiText("Reviewed with ") + r.reviewer + "\n\n" + r.answer
      : uiError(r.error) || uiText("Still in progress. Check back later.");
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
      !confirm(uiText("Overwrite the saved workflow?"))
    )
      return;
    const selection = members.slice();
    await api("/api/flows", { action: "save", name: n, members: selection });
    if (old) old.members = selection;
    else flows.push({ name: n, members: selection });
    list();
    return n;
  };
  button(actions, uiText("Save"), save, true);
  button(actions, uiText("Save & start"), async () => {
    if (!query.value.trim()) throw Error(uiText("Enter a task."));
    // A saved template may have been created in either language.
    const reference = "Dokument-ID oder Referenz:";
    if ([reference, enterpriseEnglish[reference]].some(label => query.value.trimEnd().endsWith(label)))
      throw Error(uiText("Add a document ID or reference."));
    const n = await save();
    if (!n) return;
    output.hidden = false;
    output.textContent = uiText("Agents are working…");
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
        uiText("Load"),
        () => {
          name.value = f.name;
          members = f.members.slice();
          draw();
        },
        true,
      );
      button(
        d,
        uiText("Delete"),
        async () => {
          if (confirm(uiText("Delete workflow?"))) {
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
