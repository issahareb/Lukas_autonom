// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
const guides = {
  openai: {
    label: "ChatGPT · OpenAI API",
    url: "https://platform.openai.com/api-keys",
    price: "https://openai.com/api/pricing/",
    steps: [
      uiText("Sign in to the OpenAI platform. Choose the correct organization and a separate test project."),
      uiText("Check your API credit in Billing and set a spending alert. API usage is billed separately from your ChatGPT subscription."),
      uiText("Open API keys and select “Create new secret key”. Give it a name. The key needs access to the model list and the Responses API."),
      uiText("Copy the key now. The full value appears only once."),
    ],
  },
  anthropic: {
    label: "Claude · Anthropic",
    url: "https://platform.claude.com/keys/api-keys",
    price: "https://www.anthropic.com/pricing",
    steps: [
      uiText("Sign in to the Claude Console and choose a dedicated test workspace."),
      uiText("Check your API credit and the workspace spending limits in Billing."),
      uiText("Open API Keys and click “Create Key”. Select the workspace, give the key a name and choose a short expiry if possible."),
      uiText("Create the key and copy it from the confirmation dialog."),
    ],
  },
  google: {
    label: "Gemini · Google",
    url: "https://aistudio.google.com/apikey",
    price: "https://ai.google.dev/gemini-api/docs/pricing",
    steps: [
      uiText("Sign in to Google AI Studio with your Google account."),
      uiText("Open API Keys and select “Create API key”. Choose a Google Cloud project or create a dedicated test project."),
      uiText("Check quotas and billing. Restrict key usage to the Gemini API."),
      uiText("Create the key and copy it from AI Studio."),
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
    ? uiText("Model approvals (") + pending.length + ")"
    : uiText("AI providers & models");
  $("openProviders").onclick = () => {
    showTab("plugins");
    root.scrollIntoView({ block: "start" });
  };
  add(root, "h3", uiText("AI providers & models"));
  add(
    root,
    "p",
    state.demo ? uiText("This demo includes AI models. Choose a model per agent in the chat or use automatic selection. You can start without your own key.")
      : uiText("Choose an approved model per agent. Personal API keys are optional. Your administrator can configure local models or request managed hosting. External plugins are optional."),
    "notice",
  );
  const allowed = state.modelCatalog.keyProviders ?? Object.keys(guides);
  if (!allowed.includes(selectedProvider)) selectedProvider = allowed[0];
  const own = add(root, "details");
  own.hidden = !allowed.length;
  if (!allowed.length) add(root, "p", uiText("Personal API connections are disabled by your organization."), "small");
  add(own, "summary", uiText("Connect your own provider · optional"));
  own.open = accounts.some((a) => a.provider !== "included");
  add(own, "label", uiText("Provider")).htmlFor = "providerChoice";
  const selector = add(own, "select");
  selector.id = "providerChoice";
  opts(
    selector,
    Object.entries(guides).filter(([id]) => allowed.includes(id)).map(([v, g]) => [v, g.label]),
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
    notify(uiText("Saved. Check each agent's model selection in the chat."));
  }
  function status(node, row) {
    if (!row) return;
    add(
      node,
      "p",
      row.failed
        ? uiText("Refresh failed. The previous model list is still available.")
        : row.checked
          ? uiText("Last checked on ") +
            new Date(row.checked).toLocaleString(uiLocale)
          : uiText("Awaiting the first check."),
      "small",
    );
    button(
      node,
      uiText("Refresh model list"),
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
        uiText("Connected · ") +
          row.approved.length +
          uiText(" of ") +
          row.catalog.length +
          uiText(" models approved."),
      );
      status(panel, row);
      button(
        panel,
        uiText("Delete connection"),
        async () => {
          if (
            confirm(
              uiText("Delete the saved key and switch affected agents to automatic selection? Also revoke the key with your provider."),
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
      row ? uiText("Replace key") : uiText("Create an API key"),
    );
    const list = add(guide, "ol");
    for (const step of g.steps) add(list, "li", step);
    add(guide, "p", uiText("The model list does not confirm available API credit."), "small");
    link(guide, uiText("Create a key at ") + g.label + uiText(" ↗"), g.url);
    add(
      guide,
      "p",
      uiText("Paste the key only here. It is encrypted and used for this account. After testing, delete the connection and revoke the key with the provider."),
      "small",
    );
    add(
      guide,
      "label",
      uiText("API key for ") + g.label + uiText(" · required"),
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
        uiText("The owner must first set up secure key storage."),
        "notice",
      );
      return;
    }
    const consent = add(guide, "label");
    const check = add(consent, "input");
    check.type = "checkbox";
    consent.append(
      uiText(" I agree to charges on my API account. Selecting this model sends chat history, group contributions and retrieved content to this provider. "),
    );
    link(consent, uiText("Check prices ↗"), g.price);
    button(guide, uiText("Check & connect"), async () => {
      if (!field.value.trim())
        throw Error(uiText("This provider requires an API key."));
      if (!check.checked)
        throw Error(uiText("Confirm the costs and data sharing."));
      const secret = field.value.trim();
      field.value = "";
      await update({ action: "connect", provider, secret });
      notify(
        uiText("Connected. New models need owner approval. Choose approved models in chat."),
      );
    });
  }
  selector.onchange = draw;
  if (allowed.length) draw();
  if (!owner) return;
  const admin = add(root, "details");
  admin.open = !!pending.length;
  add(admin, "summary", uiText("Model updates · ") + pending.length + uiText(" suggestions"));
  add(
    admin,
    "p",
    uiText("We check connected model lists daily. New entries can include older variants. Compare price and suitability. Approvals preserve your current selections. Personal keys stay private."),
    "small",
  );
  status(
    admin,
    accounts.find((a) => a.provider === "included"),
  );
  add(admin, "h3", uiText("Automatic model selection"));
  add(
    admin,
    "p",
    uiText("Changes apply to all agents using automatic selection from the next task. Manual selections stay as they are."),
    "small",
  );
  for (const [tier, label] of [
    ["basic", uiText("Quick questions")],
    ["medium", uiText("Standard tasks")],
    ["hard", uiText("Complex tasks")],
  ]) {
    const row = add(admin, "div", undefined, "row");
    add(row, "label", label).htmlFor = "tier-" + tier;
    const select = add(row, "select");
    select.id = "tier-" + tier;
    opts(
      select,
      [
        ["", uiText("System default")],
        ...state.models
          .filter((m) => m.startsWith("openai:"))
          .map((m) => [m, m.slice(7)]),
      ],
      tiers[tier] || "",
    );
    button(
      row,
      uiText("Apply"),
      async () => {
        if (confirm(label + uiText(" for everyone using automatic selection?")))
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
  picker.setAttribute("aria-label", uiText("Suggestion"));
  opts(
    picker,
    pending.map(({ provider, model }, i) => [
      String(i),
      (provider === "included" ? uiText("Included · ") : uiText("Personal account · ")) + model,
    ]),
    "0",
  );
  const info = add(admin, "p", undefined, "small");
  picker.onchange = () => {
    const item = pending[Number(picker.value)];
    empty(info);
    info.append(
      item.provider === "included"
        ? uiText("Approval starts a short model test billed to the demo. ")
        : uiText("Approval allows use with a personal API account. "),
    );
    link(
      info,
      uiText("Provider pricing ↗"),
      guides[item.provider === "included" ? "openai" : item.provider].price,
    );
  };
  picker.onchange();
  for (const [action, label] of [
    ["approve", uiText("Approve")],
    ["dismiss", uiText("Hide")],
  ])
    button(
      admin,
      label,
      async () => {
        const item = pending[Number(picker.value)];
        if (
          confirm(
            item.model + uiText(" for this provider ") + label.toLowerCase() + "?",
          )
        )
          await update({ ...item, action });
      },
      action === "dismiss",
    );
}
