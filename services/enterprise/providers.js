// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
const guides = {
  openai: {
    label: "ChatGPT · OpenAI API",
    url: "https://platform.openai.com/api-keys",
    price: "https://openai.com/api/pricing/",
    steps: [
      "Melde Dich auf der OpenAI-Plattform an. Wähle die richtige Organisation und ein eigenes Testprojekt.",
      "Prüfe im Bereich Billing das API-Guthaben und richte einen Kostenalarm ein. Die API wird getrennt vom ChatGPT-Abo abgerechnet.",
      "Öffne API keys und wähle „Create new secret key“. Vergib einen Namen. Der Schlüssel braucht Zugriff auf die Modellliste und die Responses API.",
      "Kopiere den angezeigten Schlüssel direkt. Er wird nur einmal vollständig angezeigt.",
    ],
  },
  anthropic: {
    label: "Claude · Anthropic",
    url: "https://platform.claude.com/keys/api-keys",
    price: "https://www.anthropic.com/pricing",
    steps: [
      "Melde Dich in der Claude Console an und wähle für den Test einen eigenen Workspace.",
      "Prüfe unter Billing das API-Guthaben und die Ausgabenlimits des Workspace.",
      "Öffne API Keys und klicke auf „Create Key“. Wähle den Workspace, vergib einen Namen und setze nach Möglichkeit ein kurzes Ablaufdatum.",
      "Erstelle den Schlüssel und kopiere ihn aus dem Bestätigungsfenster.",
    ],
  },
  google: {
    label: "Gemini · Google",
    url: "https://aistudio.google.com/apikey",
    price: "https://ai.google.dev/gemini-api/docs/pricing",
    steps: [
      "Melde Dich mit Deinem Google-Konto bei Google AI Studio an.",
      "Öffne API Keys und wähle „Create API key“. Wähle ein Google-Cloud-Projekt oder erstelle ein eigenes Testprojekt.",
      "Prüfe Kontingent und Abrechnung. Begrenze die Verwendung des Schlüssels auf die Gemini API.",
      "Erstelle den Schlüssel und kopiere ihn aus AI Studio.",
    ],
  },
};
let selectedProvider = "openai";
function renderProviders() {
  const root = $("providers"),
    { accounts, pending, tiers } = state.modelCatalog;
  empty(root);
  const owner = state.user.role === "owner";
  $("openProviders").textContent = pending.length
    ? "Modellfreigaben (" + pending.length + ")"
    : "KI-Anbieter & Modelle";
  $("openProviders").onclick = () => {
    showTab("plugins");
    root.scrollIntoView({ block: "start" });
  };
  add(root, "h3", "KI-Anbieter & Modelle");
  add(
    root,
    "p",
    "Die Demo enthält bereits KI-Modelle. Du kannst im Chat für jeden Agenten ein Modell wählen oder die Automatik nutzen. Dafür brauchst Du keinen eigenen Schlüssel.",
    "notice",
  );
  const own = add(root, "details");
  add(own, "summary", "Eigenen Anbieter verbinden · optional");
  own.open = accounts.some((a) => a.provider !== "included");
  add(own, "label", "Anbieter").htmlFor = "providerChoice";
  const selector = add(own, "select");
  selector.id = "providerChoice";
  opts(
    selector,
    Object.entries(guides).map(([v, g]) => [v, g.label]),
    selectedProvider,
  );
  const panel = add(own, "div");
  panel.id = "providerGuide";
  const link = (node, title, url) => {
    const a = add(node, "a", title);
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  };
  async function update(data) {
    await api("/api/providers", data);
    await load();
    notify("Gespeichert. Prüfe im Chat die Modellwahl des jeweiligen Agenten.");
  }
  function status(node, row) {
    if (!row) return;
    add(
      node,
      "p",
      row.failed
        ? "Aktualisierung fehlgeschlagen. Letzte Modellliste bleibt erhalten."
        : row.checked
          ? "Zuletzt geprüft am " +
            new Date(row.checked).toLocaleString("de-DE")
          : "Erste Prüfung steht aus.",
      "small",
    );
    button(
      node,
      "Modellliste aktualisieren",
      () => update({ provider: row.provider, action: "refresh" }),
      true,
    );
  }
  function draw() {
    empty(panel);
    const provider = (selectedProvider = selector.value),
      g = guides[provider];
    const row = accounts.find((a) => a.provider === provider);
    if (row) {
      add(
        panel,
        "p",
        "Verbunden · " +
          row.approved.length +
          " von " +
          row.catalog.length +
          " Modellen freigegeben.",
      );
      status(panel, row);
      button(
        panel,
        "Verbindung löschen",
        async () => {
          if (
            confirm(
              "Gespeicherten Schlüssel löschen und die betroffenen Agenten auf Automatik setzen? Widerrufe den Schlüssel zusätzlich beim Anbieter.",
            )
          )
            await update({ provider, action: "disconnect" });
        },
        true,
      );
    }
    const guide = add(panel, "details");
    guide.open = !row;
    add(
      guide,
      "summary",
      row ? "Schlüssel ersetzen" : "API-Schlüssel erstellen",
    );
    const list = add(guide, "ol");
    for (const step of g.steps) add(list, "li", step);
    link(guide, "Schlüssel bei " + g.label + " erstellen ↗", g.url);
    add(
      guide,
      "p",
      "Füge den Schlüssel nur hier ein. Er wird verschlüsselt gespeichert und für dieses Konto verwendet. Nach dem Test Verbindung löschen und den Schlüssel beim Anbieter widerrufen.",
      "small",
    );
    add(
      guide,
      "label",
      "API-Schlüssel für " + g.label + " · erforderlich",
    ).htmlFor = "providerSecret";
    const field = add(guide, "input");
    field.id = "providerSecret";
    field.type = "password";
    field.autocomplete = "off";
    field.required = true;
    field.maxLength = 4096;
    if (!state.writable) {
      field.disabled = true;
      add(
        guide,
        "p",
        "Die sichere Schlüsselspeicherung muss zuerst von der Geschäftsführung eingerichtet werden.",
        "notice",
      );
      return;
    }
    const consent = add(guide, "label");
    const check = add(consent, "input");
    check.type = "checkbox";
    consent.append(
      " Ich akzeptiere die Abrechnung über mein API-Konto. Bei Auswahl des Modells gehen auch Verlauf, Gruppenbeiträge und abgerufene Inhalte an diesen Anbieter. ",
    );
    link(consent, "Preise prüfen ↗", g.price);
    button(guide, "Prüfen & verbinden", async () => {
      if (!field.value.trim())
        throw Error("Für diesen Anbieter ist ein API-Schlüssel erforderlich.");
      if (!check.checked)
        throw Error("Bitte Kosten und Datenübertragung bestätigen.");
      const secret = field.value.trim();
      field.value = "";
      await update({ action: "connect", provider, secret });
      notify(
        "Verbunden. Neue Modelle brauchen die Freigabe der Geschäftsführung. Wähle freigegebene Modelle im Chat.",
      );
    });
  }
  selector.onchange = draw;
  draw();
  if (!owner) return;
  const admin = add(root, "details");
  admin.open = !!pending.length;
  add(admin, "summary", "Modellupdates · " + pending.length + " Vorschläge");
  add(
    admin,
    "p",
    "Wir prüfen die verbundenen Modelllisten täglich. Neue Einträge können ältere Varianten enthalten. Vergleiche Preise und Eignung. Freigaben ändern keine laufende Auswahl. Eigene Schlüssel bleiben persönlich.",
    "small",
  );
  status(
    admin,
    accounts.find((a) => a.provider === "included"),
  );
  add(admin, "h3", "Automatische Modellwahl");
  add(
    admin,
    "p",
    "Änderungen gelten für alle Agenten mit Automatik ab dem nächsten Auftrag. Manuelle Einstellungen bleiben erhalten.",
    "small",
  );
  for (const [tier, label] of [
    ["basic", "Kurze Fragen"],
    ["medium", "Standardaufgaben"],
    ["hard", "Komplexe Aufgaben"],
  ]) {
    const row = add(admin, "div", undefined, "row");
    add(row, "label", label).htmlFor = "tier-" + tier;
    const select = add(row, "select");
    select.id = "tier-" + tier;
    opts(
      select,
      [
        ["", "Systemstandard"],
        ...state.models
          .filter((m) => m.startsWith("openai:"))
          .map((m) => [m, m.slice(7)]),
      ],
      tiers[tier] || "",
    );
    button(
      row,
      "Übernehmen",
      async () => {
        if (confirm(label + " für alle mit Automatik ändern?"))
          await update({
            provider: "included",
            action: "tier",
            tier,
            model: select.value,
          });
      },
      true,
    );
  }
  if (!pending.length) return;
  const picker = add(admin, "select");
  picker.setAttribute("aria-label", "Vorschlag");
  opts(
    picker,
    pending.map(({ provider, model }, i) => [
      String(i),
      (provider === "included" ? "Inklusive · " : "Eigenes Konto · ") + model,
    ]),
    "0",
  );
  const info = add(admin, "p", undefined, "small");
  picker.onchange = () => {
    const item = pending[Number(picker.value)];
    empty(info);
    info.append(
      item.provider === "included"
        ? "Freigabe startet einen kurzen Modelltest auf Demo-Kosten. "
        : "Freigabe erlaubt die Nutzung mit eigenem API-Konto. ",
    );
    link(
      info,
      "Preise beim Anbieter ↗",
      guides[item.provider === "included" ? "openai" : item.provider].price,
    );
  };
  picker.onchange();
  for (const [action, label] of [
    ["approve", "Freigeben"],
    ["dismiss", "Ausblenden"],
  ])
    button(
      admin,
      label,
      async () => {
        const item = pending[Number(picker.value)];
        if (
          confirm(
            item.model + " für diesen Anbieter " + label.toLowerCase() + "?",
          )
        )
          await update({ ...item, action });
      },
      action === "dismiss",
    );
}
