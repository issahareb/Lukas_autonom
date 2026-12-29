// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
const $ = (id) => document.getElementById(id);
let token = "",
  sso = false,
  state = null,
  agent = null;
const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = String(text);
  if (cls) e.className = cls;
  return e;
};
function empty(node) {
  node.replaceChildren();
}
function add(node, tag, text, cls) {
  const e = el(tag, text, cls);
  node.append(e);
  return e;
}
async function api(path, data) {
  const r = await fetch(path, {
    method: data === undefined ? "GET" : "POST",
    headers: {
      // With Entra, the cookie carries the session; your own head protects writing requests from
      // foreign sites.
      ...(token ? { authorization: "Bearer " + token } : {}),
      "x-lukas-request": "1",
      ...(data === undefined ? {} : { "content-type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
  });
  const j = await r.json();
  if (r.status === 401 && state) {
    token = "";
    location.reload();
    throw Error(uiText("Session ended"));
  }
  if (!r.ok && path.startsWith("/api/development")) throw Error(j.error);
  if (!r.ok) throw Error(uiError(j.error) || uiText("Request failed"));
  return j;
}
function check(parent, value, label, checked) {
  const l = el("label", undefined, "check"),
    i = el("input");
  i.type = "checkbox";
  i.value = value;
  i.checked = !!checked;
  l.append(i, document.createTextNode(label));
  parent.append(l);
  return i;
}
const selected = (node) =>
  Array.from(node.querySelectorAll("input:checked")).map((x) => x.value);
function entry(parent, title, description) {
  const d = add(parent, "div", undefined, "entry");
  add(d, "strong", title);
  add(d, "div", description, "small");
  return d;
}
function formatUsage(u) {
  if (!u) return uiText("Usage unavailable");
  return (
    Object.entries(u)
      .filter(([k, v]) => typeof v === "number")
      .map(([k, v]) => k + ": " + v.toLocaleString(uiLocale))
      .join(" · ") || uiText("Usage unavailable")
  );
}
function render() {
  $("developmentNav").hidden = !state.development;
  if (!state.development && activeTab === "development") activeTab = "chat";
  const term = $("trialTerm");
  const mode = state.demo ? "demo" : "standard";
  if (term.dataset.mode !== mode) {
    for (const option of term.options) {
      option.hidden = option.disabled = option.value === "standard" ? state.demo : !state.demo;
    }
    term.value = state.demo ? (sso ? "14" : "48") : "standard";
    term.dataset.mode = mode;
  }
  const owner = state.user.role === "owner";
  // Admins manage employee accounts within their own rights.
  const manager = owner || state.user.role === "admin";
  const { runsPerUserDay, totalRunsPerDay, maxModelRounds } = state.limits;
  $("usageLimits").textContent = uiText("Limits: {gesamt} tasks per day across all users, {eigene} per person and up to {runden} model rounds per task. Each group contribution counts as one task. Test external connections under Plugins.", {
    eigene: runsPerUserDay, gesamt: totalRunsPerDay, runden: maxModelRounds,
  });
  $("identity").textContent =
    (state.user.id === "owner" ? uiText(state.user.name) : state.user.name) +
    " · " +
    roleLabel(state.user.role) +
    (state.user.trial
      ? uiText(" · Trial access until ") +
        new Date(state.user.expiresAt).toLocaleString(uiLocale)
      : state.demo ? uiText(" · Demo") : "");
  $("teamNav").hidden = !manager;
  const capacity = manager && state.accountCapacity;
  $("accountCapacity").textContent = !capacity ? "" : capacity.limit === null
    ? uiText("Accounts in use: {v1} · No fixed limit", { v1: capacity.used })
    : uiText("Accounts in use: {v1} of {v2} · Includes the owner and pending trials", { v1: capacity.used, v2: capacity.limit });
  $("invite").disabled = !!capacity && capacity.limit !== null && capacity.used >= capacity.limit;
  const adminOption = $("personRole").querySelector('option[value="admin"]');
  if (adminOption) adminOption.hidden = adminOption.disabled = !owner;
  if (!owner) $("personRole").value = "employee";
  $("upload").hidden = !owner;
  empty($("stats"));
  for (const [title, value, detail] of [
    [uiText("Agents"), state.agents.length, uiText("Individually granted")],
    [uiText("Knowledge"), state.docs.length, uiText("Available sources")],
    [
      uiText("Left today"),
      Math.max(0, Math.min(runsPerUserDay - state.usage.own, totalRunsPerDay - state.usage.total)),
      uiText("Your tasks"),
    ],
  ]) {
    const c = add($("stats"), "div", undefined, "card");
    add(c, "div", title, "sub");
    add(c, "div", value, "stat");
    add(c, "div", detail, "small");
  }
  if (!state.agents.some((a) => a.id === agent))
    agent =
      state.agents.find((a) => a.id === "knowledge")?.id ||
      state.agents[0]?.id ||
      null;
  renderChat();
  renderPlugins();
  if (typeof renderProviders === "function" && state.modelCatalog)
    renderProviders();
  renderSkills();
  showTab(activeTab);
  empty($("documents"));
  if (!state.docs.length)
    add($("documents"), "p", uiText("No documents imported yet."), "notice");
  for (const d of state.docs) {
    const row = entry($("documents"), d.title, d.source);
    if (owner) {
      const b = add(row, "button", uiText("Remove"), "secondary");
      b.onclick = async () => {
        if (confirm(uiText("Remove this document from Company Brain?")))
          await act(async () => {
            await api("/api/docs/delete", { id: d.id, revision: d.revision });
            await load();
          });
      };
    }
  }
  empty($("connections"));
  for (const [name, value] of Object.entries(state.connections)) {
    const c = add($("connections"), "div", undefined, "card");
    add(c, "h3", labels[name] || name);
    add(
      c,
      "span",
      name === "knowledge" ? uiText("Markdown index") : connectionLabel(name),
      "pill",
    );
  }
  empty($("runs"));
  for (const r of state.runs)
    entry(
      $("runs"),
      r.agent + " · " + r.status,
      [
        r.channel,
        r.model || "—",
        formatUsage(r.usage),
        new Date(r.created_at).toLocaleString(uiLocale),
      ].join(" | "),
    );
  if (!state.runs.length) add($("runs"), "p", uiText("No tasks yet."), "notice");
  // Only the management sees the security status. Older than 26 hours means: the daily security does
  // not work.
  $("backupState").hidden = !state.backups;
  if (state.backups) {
    const b = state.backups,
      at = (x) => (x ? new Date(x).toLocaleString(uiLocale) : uiText("never"));
    const stale = !b.last || Date.now() - new Date(b.last) > 26 * 3600e3;
    $("backupLine").textContent =
      uiText("Last backup: ") + at(b.last) +
      uiText(" · Verified: ") + at(b.verified) +
      uiText(" · Test restore: ") + at(b.restored) +
      uiText(" · {count} retained", { count: b.count }) +
      (stale ? uiText(" · Warning: no backup in the last 26 hours") : "");
    $("backupLine").className = stale ? "error" : "notice";
  }
  empty($("actions"));
  const STATUS = {
    vorgeschlagen: uiText("awaiting approval"),
    abgelehnt: uiText("rejected"),
    reserviert: uiText("in progress"),
    erfolgreich: uiText("executed"),
    fehlgeschlagen: uiText("failed"),
    unklar: uiText("uncertain, check status"),
    geklaert: uiText("resolved"),
  };
  for (const a of state.actions ?? []) {
    const task = a.kind === "clickup_task" ? a.payload : null;
    const d = entry(
      $("actions"),
      "#" + a.id + " " + (task ? uiText("ClickUp task") : a.summary),
      [
        STATUS[a.status] ?? a.status,
        a.user_id === state.user.id ? uiText("Your proposal") : uiText("by ") + a.user_id,
        new Date(a.created_at).toLocaleString(uiLocale),
      ].join(" · "),
    );
    d.dataset.status = a.status;
    if (task) {
      add(d, "div", uiText("List {id}", {id: task.list_id}), "small");
      if (task.due_date) add(d, "div", uiText("Due {date}", {date: task.due_date}), "small");
      add(d, "div", task.name, "approval-body");
      if (task.description) add(d, "div", task.description, "approval-body");
    }
    const row = add(d, "div", undefined, "row");
    if (a.status === "vorgeschlagen" && a.user_id === state.user.id)
      button(row, uiText("Approve and run"), async () => {
        const r = await api("/api/actions/decide", { id: a.id, approve: true, review:a.review });
        notify(uiText("Action #") + a.id + ": " + (STATUS[r.status] ?? r.status));
        await load();
      });
    if (a.status === "vorgeschlagen" && (a.user_id === state.user.id || state.user.role === "owner"))
      button(row, uiText("Reject"), async () => {
        await api("/api/actions/decide", { id: a.id, approve: false });
        await load();
      }, true);
    if (a.status === "unklar" && state.user.role === "owner")
      button(row, uiText("Mark as resolved"), async () => {
        await api("/api/actions/resolve", { id: a.id });
        await load();
      }, true);
  }
  if (!(state.actions ?? []).length)
    add($("actions"), "p", uiText("No proposals."), "notice");
  empty($("events"));
  for (const e of state.events)
    entry(
      $("events"),
      e.event,
      e.agent +
        " · " +
        (e.user_id || uiText("unknown")) +
        " · " +
        new Date(e.created_at).toLocaleString(uiLocale),
    );
  empty($("people"));
  empty($("newGrants"));
  empty($("docUsers"));
  if (manager) {
    for (const a of state.catalog)
      check(
        $("newGrants"),
        a.id,
        uiText(a.title),
        ["knowledge", "analyst", "writer"].includes(a.id),
      );
    for (const u of state.users) {
      if (owner && u.role !== "owner" && u.active && (u.permanent || Date.parse(u.expires_at) > Date.now()))
        check($("docUsers"), u.id, u.name, false);
      // Admins see admins and management, but only change employees.
      const editable = owner ? true : u.role === "employee";
      const row = entry($("people"), u.id === "owner" ? uiText(u.name) : u.name, u.id + " · " + roleLabel(u.role));
      if (u.trial_48h)
        add(
          row,
          "div",
          u.activated_at
            ? uiText("Trial access until ") + new Date(u.expires_at).toLocaleString(uiLocale)
            : uiText("48 hours from first sign-in · pending"),
          "small",
        );
      else {
        add(row, "div", u.permanent ? uiText("No expiry date")
          : uiText("Access until ") + new Date(u.expires_at).toLocaleString(uiLocale), "small");
        if (owner && !state.demo && u.active && !u.permanent && Date.parse(u.expires_at) > Date.now()) {
          const extend = add(row, "button", uiText("Remove expiry"), "secondary");
          extend.onclick = () => {
            if (!confirm(uiText("Allow ongoing access for {name}?", { name: u.name }))) return;
            act(async () => {
              await api("/api/users/update", { id: u.id, removeExpiry: true });
              await load();
            });
          };
        }
      }
      const roles = el("select");
      for (const v of u.id === "owner" ? ["owner"] : owner ? ["admin", "employee"] : editable ? ["employee"] : [u.role]) {
        const o = add(roles, "option", roleLabel(v));
        o.value = v;
        o.selected = v === u.role;
      }
      row.append(roles);
      const g = add(row, "div");
      for (const a of owner ? state.catalog : state.catalog.concat(u.agents.filter((x) => !state.catalog.some((c) => c.id === x)).map((x) => ({ id: x, title: x }))))
        check(g, a.id, uiText(a.title), u.agents.includes(a.id));
      const active = check(row, "active", uiText("Active"), u.active);
      const slack = el("input");
      slack.placeholder = uiText("Slack member ID");
      slack.setAttribute("aria-label", uiText("Slack ID for ") + u.name);
      slack.value = u.slack_id || "";
      row.append(slack);
      const b = add(row, "button", uiText("Save permissions"), "secondary");
      b.onclick = () =>
        act(async () => {
          await api("/api/users/update", {
            id: u.id,
            role: roles.value,
            active: active.checked,
            agents: selected(g),
            slackId: slack.value.trim(),
          });
          await load();
          notify(uiText("Permissions saved."));
        });
      if (u.id === "owner" || !editable) {
        roles.disabled = true;
        active.disabled = true;
        for (const x of g.querySelectorAll("input")) x.disabled = true;
      }
      if (!editable) {
        slack.disabled = true;
        b.hidden = true;
      } else if (!owner) {
        // Agents outside of their own rights cannot change an admin.
        for (const x of g.querySelectorAll("input"))
          if (!state.user.agents.includes(x.value)) x.disabled = true;
      }
    }
  }
}
$("invite").onclick = () =>
  act(async () => {
    const r = await api("/api/users", {
      name: $("personName").value,
      trial48h: !sso && $("trialTerm").value === "48",
      ...(sso ? { entraId: $("personEntra").value.trim() } : {}),
      role: $("personRole").value,
      agents: selected($("newGrants")),
    });
    $("tokenOut").textContent = r.token
      ? uiText("Personal access key: ") + r.token
      : uiText("Account created. The user can sign in with their Microsoft account.");
    await load();
  });
$("importDocs").onclick = () =>
  act(async () => {
    const roles = selected($("docRoles")),
      userIds = selected($("docUsers"));
    const input = $("docfile"), submit = $("importDocs");
    if (submit.disabled) return;
    const files = Array.from(input.files);
    if (!files.length) throw Error(uiText("Choose a file."));
    if (files.length > 100) throw Error(uiText("Select up to 100 files at a time."));
    const known = new Map(state.docs.map(d => [d.source, {id: d.id, revision: d.revision}]));
    if (new Set(files.map(f => f.name)).size !== files.length)
      throw Error(uiText("Multiple files have the same name. Rename them before importing."));
    submit.disabled = input.disabled = true;
    try {
      const documents = [];
      let bytes = 0;
      for (const f of files) {
        bytes += f.size;
        if (f.size > 100000 || !/[.](md|txt|markdown)$/i.test(f.name))
          throw Error(uiText("Select Markdown or text files up to 100 kB each."));
        if (bytes > 650000) throw Error(uiText("Split the selection into smaller batches."));
        let content;
        try {
          content = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
        } catch {
          throw Error(uiText("Unable to read a file as UTF-8. No documents imported."));
        }
        if (!content.trim() || content.includes("\0"))
          throw Error(uiText("Empty or binary file. No documents imported."));
        const source = "obsidian:" + f.name;
        documents.push({ title: f.name, source, content, roles, userIds, expected: known.get(source) ?? null });
      }
      if (new Blob([JSON.stringify({ documents })]).size > 650000)
        throw Error(uiText("Split the selection into smaller batches."));
      const replacements = documents.filter(d => d.expected).length;
      if (replacements && !confirm(uiText("Replace the content and permissions of ") + replacements + uiText(" existing documents?")))
        return;
      const saved = await api("/api/docs/batch", { documents });
      if (saved.ids?.length !== files.length) throw Error(uiText("Import status unknown. Refresh the list."));
      input.value = "";
      for (const box of document.querySelectorAll("#docRoles input, #docUsers input")) box.checked = false;
      try { await load(); }
      catch { throw Error(uiText("Import saved. Refresh the list.")); }
      notify(files.length === 1 ? uiText("Document imported.") : files.length + uiText(" documents imported."));
    } finally {
      submit.disabled = input.disabled = false;
    }
  });
let activeTab = "chat",
  groupMode = false,
  participants = [],
  working = false;
const labels = {
  knowledge: "Company Brain",
  mail: uiText("Email"),
  project: "ClickUp",
  meeting: "Fathom",
  slack: "Slack",
  mcp: "MCP",
};
const title = (k) => uiText(state.agents.find((a) => a.id === k)?.title) || k;
const selectedSkill = (k) =>
  state.skills.find((s) => s.agent === k && s.active);
function connectionLabel(k) {
  const v = state.plugins[k];
  if (v?.blocked && !v.local) return uiText("Disabled by your organization");
  if (v?.reconnect) return uiText("Reconnect to confirm the approved server and tool");
  if (v?.local) return uiText("Company Brain · internal");
  if (!v?.configured) return uiText("Disconnected");
  if (v.verified)
    return uiText("Checked on ") + new Date(v.verified).toLocaleDateString(uiLocale);
  return k === "slack"
    ? uiText("Ready for /lukas help")
    : uiText("Configured · check pending");
}
function notify(text, bad = false) {
  $("notice").hidden = !text;
  $("notice").textContent = text;
  $("notice").className = bad ? "error" : "";
}
async function load() {
  state = await api("/api/state");
  if (location.hash === "#google-return" || location.hash === "#google-error") {
    const complete = location.hash === "#google-return";
    window.history.replaceState(null, "", "/");
    activeTab = "plugins";
    let success = false;
    if (complete) {
      try {
        await googleRequest({ action: "finish" });
        state = await api("/api/state");
        success = true;
      } catch { /* No provider messages, codes or credentials in the UI. */ }
    }
    notify(success ? uiText("Google connection saved.") :
      uiText("Google connection failed. Check your access and try again."), !success);
  }
  render();
}
async function act(fn) {
  try {
    notify("");
    await fn();
  } catch (e) {
    notify(e.message, true);
  }
}
function button(parent, label, fn, muted = false) {
  const b = add(parent, "button", label, muted ? "secondary" : "");
  b.type = "button";
  b.onclick = async () => {
    if (b.disabled) return;
    b.disabled = true;
    try {
      await act(fn);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
function opts(node, items, value) {
  empty(node);
  for (const [v, t] of items) {
    const o = add(node, "option", t);
    o.value = v;
    o.selected = v === value;
  }
}
let developmentView, developmentLoading = false;
function showTab(k) {
  activeTab = k;
  for (const b of document.querySelectorAll("[data-jump]")) {
    $(b.dataset.jump).hidden = b.dataset.jump !== k || b.hidden;
    if (b.dataset.jump === k) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  $("stats").hidden = k !== "chat";
  $("refresh").hidden = k === "development";
  if (k !== "development" || !state?.development) {
    developmentView?.();
    developmentView = undefined;
  } else if (!developmentView && !developmentLoading) {
    developmentLoading = true;
    void import("/development.js").then(({ mountDevelopment }) => {
      if (activeTab === "development" && state?.development)
        developmentView = mountDevelopment($("developmentView"), { locale: uiLocale, request: api });
    }).catch(() => notify(uiText("Anfrage fehlgeschlagen"))).finally(() => { developmentLoading = false; });
  }
}
for (const b of document.querySelectorAll("[data-jump]"))
  b.onclick = () => {
    showTab(b.dataset.jump);
    if (b.dataset.jump === "ops") void act(openOperations);
    notify("");
    window.scrollTo(0, 0);
  };
$("access").onsubmit = async (e) => {
  e.preventDefault();
  if ($("signin").disabled) return;
  token = $("key").value.trim();
  $("loginError").textContent = "";
  $("signin").disabled = true;
  $("signin").textContent = uiText("Signing in…");
  try {
    await load();
    $("login").hidden = true;
    $("workspace").hidden = false;
    $("logout").classList.remove("hidden");
    $("key").value = "";
  } catch (e) {
    token = "";
    $("loginError").textContent =
      e.message === uiText("Sign-in required")
        ? uiText("This key is invalid or expired. Check your personal access key.")
        : e.message;
  } finally {
    $("signin").disabled = false;
    $("signin").textContent = uiText("Sign in");
  }
};
$("logout").onclick = async () => {
  developmentView?.();
  if (sso) await api("/api/logout", {}).catch(() => {});
  token = "";
  state = null;
  location.reload();
};
function signedIn() {
  $("login").hidden = true;
  $("workspace").hidden = false;
  $("logout").classList.remove("hidden");
}
// Using Entra: Key form, Microsoft login, and use an existing session (cookie) the same.
void (async () => {
  try {
    const h = await (await fetch("/health", { cache: "no-store" })).json();
    $("demoChoices").hidden = !h.demo;
    sso = h.sso === true;
    if (!sso) return;
    $("access").hidden = true;
    $("entraLogin").hidden = false;
    for (const x of document.querySelectorAll(".key-only")) x.hidden = true;
    $("personEntra").hidden = false;
    if (new URLSearchParams(location.search).has("anmeldung"))
      $("entraError").textContent =
        uiText("Sign-in failed. Your Microsoft account has no active access.");
    try {
      await load();
      signedIn();
    } catch {
      /* Keep sign-in available when there is no session. */
    }
  } catch {
    /* Key sign-in remains available if the status check fails. */
  }
})();
$("refresh").onclick = () => act(load);
try {
  document.documentElement.dataset.theme =
    localStorage.getItem("enterpriseTheme") || "light";
} catch {}
$("themeToggle").onclick = () => {
  const t =
    document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem("enterpriseTheme", t);
  } catch {}
};
const connected = (k) => !state.plugins[k] || state.plugins[k].configured;
function renderChat() {
  const keys = state.agents.map((a) => a.id);
  participants = participants.filter((k) => keys.includes(k) && connected(k));
  $("solo").className = groupMode ? "secondary" : "";
  $("group").className = groupMode ? "" : "secondary";
  $("hint").textContent = groupMode
    ? uiText("Choose two to four agents in order. Each reads prior group contributions. The last summarizes them. Direct chats stay separate.")
    : uiText("Choose an agent. Its model selection also applies to groups and Slack.");
  const list = $("agentCards");
  empty(list);
  if (!keys.length) add(list, "p", uiText("No agents available yet."));
  for (const a of state.agents) {
    const k = a.id,
      position = participants.indexOf(k),
      on = groupMode ? position >= 0 : agent === k;
    const b = add(
      list,
      "button",
      undefined,
      "agentButton" + (on ? " active" : ""),
    );
    b.setAttribute("aria-pressed", String(on));
    add(
      b,
      "strong",
      (groupMode && on ? String(position + 1) + ". " : "") +
        (selectedSkill(k)?.name || uiText(a.title)),
    );
    add(
      b,
      "span",
      selectedSkill(k) ? uiText(a.title) + uiText(" · Skill active") : uiText(a.description),
    );
    add(
      b,
      "small",
      connected(k)
        ? state.settings[k] === "auto"
          ? uiText("Automatic")
          : (state.settings[k] || uiText("No model")).split(":").pop()
        : uiText("Set up plugin"),
    );
    b.disabled = working;
    b.onclick = () => {
      if (groupMode && !connected(k)) {
        showTab("plugins");
        return;
      }
      if (groupMode) {
        if (position >= 0) participants.splice(position, 1);
        else if (participants.length < 4) participants.push(k);
        else return notify(uiText("Select up to four agents."), true);
      } else agent = k;
      notify("");
      $("runState").textContent = "";
      renderChat();
    };
  }
  $("routing").hidden = groupMode || !agent;
  opts(
    $("model"),
    [
      ["auto", uiText("Automatic by task")],
      ...(state.settings[agent] && state.settings[agent] !== "auto" &&
      !state.models.includes(state.settings[agent])
        ? [[state.settings[agent], uiText("Model unavailable · choose another")]]
        : []),
      ...state.models.map((x) => [
        x,
        x.startsWith("own:")
          ? uiText("Personal account · ") + x.slice(4)
          : uiText("Included · ") + x,
      ]),
    ],
    state.settings[agent],
  );
  $("model").disabled = working;
  $("group").disabled = $("solo").disabled = working;
  const stream = $("messages");
  empty(stream);
  const room = groupMode ? "web:" + participants.join(",") : "web";
  for (const m of state.history.filter(
    (t) =>
      t.channel === room && t.agent === (groupMode ? participants[0] : agent),
  )) {
    const row = add(stream, "div", undefined, "bubble " + m.role);
    add(
      row,
      "strong",
      m.role === "user"
        ? uiText("You")
        : title(m.speaker || m.agent) +
            " · " +
            (m.model || "").split(":").pop(),
    );
    add(row, "div", m.body);
  }
  requestAnimationFrame(() => (stream.scrollTop = stream.scrollHeight));
  $("ask").textContent = groupMode
    ? uiText("To the group (") + participants.length + ")"
    : uiText("To ") + (selectedSkill(agent)?.name || title(agent) || uiText("your agent"));
  $("send").disabled =
    working ||
    !state.models.length ||
    (groupMode ? participants.length < 2 : !agent);
  $("send").textContent = working
    ? uiText("Running…")
    : groupMode
      ? uiText("Start group round")
      : !connected(agent)
        ? uiText("Set up plugin")
        : uiText("Send");
}
$("group").onclick = () => {
  groupMode = true;
  $("runState").textContent = "";
  renderChat();
};
$("solo").onclick = () => {
  groupMode = false;
  $("runState").textContent = "";
  renderChat();
};
$("model").onchange = () =>
  act(async () => {
    await api("/api/model", { agent, model: $("model").value });
    await load();
    notify(uiText("Model for ") + title(agent) + uiText(" saved."));
  });
$("clear").onclick = () =>
  act(async () => {
    if (
      confirm(
        uiText("Delete all your chat histories, including groups and Slack?"),
      )
    ) {
      await api("/api/history/clear", {});
      await load();
      $("runState").textContent = uiText("Your chat histories were deleted.");
    }
  });
$("send").onclick = async () => {
  if (!groupMode && !connected(agent)) return showTab("plugins");
  const query = $("prompt").value.trim();
  if (working || !query) return;
  working = true;
  renderChat();
  notify("");
  $("runState").textContent = groupMode
    ? participants.map(title).join(" → ") + uiText(" working…")
    : uiText("Preparing a reply…");
  try {
    const r = await api(
      "/api/run",
      groupMode ? { members: participants, query } : { agent, query },
    );
    $("prompt").value = "";
    $("runState").textContent = (r.replies || [r])
      .map((x) => x.agent + " · " + x.model + " · " + formatUsage(x.tokens))
      .join("\n");
    if (r.warning) notify(uiError(r.warning), true);
    await load();
  } catch (e) {
    $("runState").textContent = e.message;
    await load().catch(() => {});
  } finally {
    working = false;
    renderChat();
  }
};
$("prompt").onkeydown = (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) $("send").click();
};
function renderSkills() {
  const box = $("installed");
  empty(box);
  const choices = state.agents.map((a) => [a.id, uiText(a.title)]);
  opts($("skillAgent"), choices, $("skillAgent").value || agent);
  for (const s of state.skills) {
    const section = add(box, "div", undefined, "entry"),
      bar = add(section, "div", undefined, "row between");
    add(bar, "strong", s.name + " · " + title(s.agent));
    add(bar, "span", s.active ? uiText("Active") : uiText("Inactive"), "pill");
    const details = add(section, "details");
    add(details, "summary", uiText("View instructions"));
    add(details, "div", s.instructions, "result");
    const editor = add(section, "details");
    add(editor, "summary", uiText("Edit version {version}", { version: s.revision }));
    const draft = add(editor, "textarea");
    draft.setAttribute("aria-label", uiText("Instructions for ") + s.name);
    draft.value = s.instructions;
    draft.maxLength = 12000;
    const change = async action => {
      if (!confirm(uiText("This change disables the skill until you review it again. Continue?"))) return;
      await api("/api/skill", {
        action, id: s.id, revision: s.revision,
        raw: action === "revise" ? draft.value : undefined,
      });
      await load();
      notify(uiText("Version saved. Review before activating."));
    };
    button(editor, uiText("Save new version"), () => change("revise"));
    if (s.reversible) button(editor, uiText("Restore previous version"), () => change("rollback"));
    const row = add(section, "div", undefined, "row");
    for (const [action, label] of [
      [
        s.active ? "disable" : "enable",
        s.active ? uiText("Deactivate") : uiText("Activate"),
      ],
      ["remove", uiText("Remove")],
    ]) {
      button(
        row,
        label,
        async () => {
          if (action === "remove" && !confirm(uiText("Remove “{name}”?", { name: s.name }))) return;
          if (
            action === "enable" &&
            selectedSkill(s.agent) &&
            !confirm(uiText("Disable the current skill for this agent?"))
          )
            return;
          await api("/api/skill", { action, id: s.id, revision: s.revision });
          await load();
          notify(uiText("Skill updated."));
        },
        action === "remove",
      );
    }
  }
}
$("skillFile").onchange = () =>
  act(async () => {
    const f = $("skillFile").files[0];
    if (!f) return;
    if (f.size > 64000 || !/[.](md|txt|markdown)$/i.test(f.name))
      throw Error(uiText("Choose a small Markdown file."));
    const raw = await f.text();
    $("skillText").value = raw;
    $("skillName").value = "";
  });
$("install").onclick = () =>
  act(async () => {
    await api("/api/skill", {
      action: "install",
      name: $("skillName").value.trim(),
      raw: $("skillText").value,
      agent: $("skillAgent").value,
    });
    $("skillFile").value = $("skillText").value = $("skillName").value = "";
    $("installer").open = false;
    await load();
    notify(uiText("Skill installed. Select Activate to turn it on."));
  });
$("cancelBuild").onclick = () => $("wizard").close();
$("builder").onclick = $("openBuilder").onclick = () => {
  const root = $("steps");
  empty(root);
  $("wizard").showModal();
  const task = add(root, "div");
  add(task, "p", uiText("What should your agent do?"));
  const prompt = add(task, "textarea");
  prompt.placeholder = uiText("Describe a custom task");
  const choices = add(task, "div", undefined, "row");
  for (const t of [
    uiText("Compare quotes"),
    uiText("Summarize emails"),
    uiText("Write meeting minutes"),
    uiText("Write customer communications"),
  ])
    button(
      choices,
      t,
      () => {
        prompt.value = t;
      },
      true,
    );
  const next = button(task, uiText("Continue"), () => {
    if (!prompt.value.trim()) {
      prompt.focus();
      return;
    }
    task.hidden = true;
    const source = add(root, "div");
    add(source, "p", uiText("Which specialist should this build on?"));
    const base = add(source, "select");
    opts(
      base,
      state.agents.map((a) => [a.id, uiText(a.title)]),
      agent,
    );
    add(source, "p", uiText("What should the agent be called?"));
    const name = add(source, "input");
    name.maxLength = 64;
    name.value = prompt.value.slice(0, 40);
    add(source, "p", uiText("What result do you need?"));
    const format = add(source, "input");
    format.value = uiText("Brief summary and next steps");
    add(
      source,
      "p",
      uiText("The builder creates a personal skill profile using the selected agent's permissions and model."),
      "small",
    );
    button(
      source,
      uiText("Back"),
      () => {
        source.remove();
        task.hidden = false;
      },
      true,
    );
    button(source, uiText("Preview"), () => {
      if (!name.value.trim()) return name.focus();
      $("skillAgent").value = base.value;
      $("skillName").value = name.value;
      $("skillText").value =
        uiText("Task: ") +
        prompt.value.trim() +
        uiText("\nResult: ") +
        format.value +
        uiText("\nUse approved sources only. Ask for missing information.");
      $("wizard").close();
      showTab("skills");
      $("installer").open = true;
      $("skillText").focus();
    });
  });
};
window.addEventListener("pagehide", () => {
  for (const preview of document.querySelectorAll(".google-preview")) {
    preview.closest("details").open = false;
    empty(preview);
  }
});

async function googleRequest(data) {
  try {
    return await api("/api/plugins/google", data);
  } catch {
    throw Error(uiText("Google connection failed. Check your access and try again."));
  }
}

function renderGoogleAccounts(list) {
  if (!state.google || !Object.keys(state.google).length) return;
  add(list, "h3", uiText("My Google accounts"));
  for (const kind of ["gmail", "drive"]) {
    const connection = state.google[kind];
    if (!connection) continue;
    const { ready, revision } = connection;
    const box = add(list, "details");
    const top = add(box, "summary");
    add(top, "strong", kind === "gmail" ? "Gmail" : "Google Drive");
    add(top, "span", revision ? uiText("Connected") : uiText("Disconnected"), "pill");
    add(box, "p", kind === "gmail" ?
      uiText("Sender and subject of up to six inbox messages. No message bodies or attachments.") :
      uiText("Names and modification times of up to twelve files. No file contents."), "small");
    const controls = add(box, "div", undefined, "row");
    const preview = add(box, "div");
    preview.setAttribute("aria-live", "polite");
    preview.className = "google-preview";
    let request = 0;
    const clear = () => { request++; empty(preview); };
    box.ontoggle = () => { if (!box.open) clear(); };
    if (!ready) {
      add(controls, "p", uiText("This connection is currently unavailable for your account."), "small");
    } else if (!revision) {
      if (!sso) add(box, "p", uiText("After returning from Google, sign in again with the same access key."), "small");
      button(controls, uiText("Connect with Google"), async () => {
        const { url } = await googleRequest({ action: "connect", kind });
        const target = new URL(url);
        if (target.origin !== "https://accounts.google.com" || target.pathname !== "/o/oauth2/v2/auth" ||
            target.searchParams.get("redirect_uri") !== location.origin + "/api/plugins/google/callback")
          throw Error(uiText("Google connection failed. Check your access and try again."));
        location.assign(target.href);
      });
    } else {
      button(controls, uiText("Load preview"), async () => {
        clear();
        const current = request;
        const { items } = await googleRequest({ action: "read", kind, revision });
        if (current !== request || !box.isConnected || !box.open) return;
        if (!items.length) add(preview, "p", uiText("No recent entries."), "small");
        for (const item of items) {
          const time = new Date(item.subtitle);
          entry(preview, item.title, kind === "drive" && Number.isFinite(time.getTime()) ?
            time.toLocaleString(uiLocale) : item.subtitle);
        }
      });
    }
    if (revision) button(controls, uiText("Disconnect"), async () => {
      if (!confirm(uiText("Remove access in L.U.K.A.S.? You can revoke access at Google separately."))) return;
      clear();
      await googleRequest({ action: "disconnect", kind, revision });
      await load();
      notify(uiText("Disconnected."));
    }, true);
  }
}

function renderPlugins() {
  const list = $("integrations");
  empty(list);
  renderGoogleAccounts(list);
  for (const k of ["slack", "mail", "project", "meeting", "mcp"]) {
    const status = state.plugins[k];
    if (!status) continue;
    const box = add(list, "details");
    box.open = status.configured && k === "slack" && !status.verified;
    const top = add(box, "summary");
    add(top, "strong", labels[k]);
    add(top, "span", connectionLabel(k), "pill");
    if (status.blocked) {
      add(box, "p", uiText("External access is off. Ask your administrator to approve this connection before setup."), "small");
      continue;
    }
    const fields = {};
    const field = (key, label, type = "text", options) => {
      const l = add(box, "label", label),
        node = add(box, options ? "select" : "input");
      node.id = "plugin-" + k + "-" + key;
      l.htmlFor = node.id;
      if (options)
        opts(
          node,
          options.map((v) => [v, v]),
        );
      else {
        node.type = type;
        node.autocomplete = type === "password" ? "new-password" : "off";
      }
      fields[key] = node;
    };
    const submit = async (action) => {
      if (
        action === "disconnect" &&
        !confirm(
          uiText("Disconnect this service? Associated chat contexts will be removed."),
        )
      )
        return;
      const data = { kind: k, action };
      if (action === "connect")
        for (const [name, node] of Object.entries(fields))
          data[name] = node.value.trim();
      try {
        await api("/api/plugin", data);
        await load();
        notify(
          action === "disconnect"
            ? uiText("Disconnected.")
            : k === "slack"
              ? uiText("Slack saved. Run /lukas help in the workspace.")
              : uiText("Connection verified."),
        );
      } catch (e) {
        let error = box.querySelector(".error") || add(box, "p", "", "error");
        error.textContent = e.message;
      } finally {
        if (fields.secret) fields.secret.value = "";
      }
    };
    if (k === "slack") {
      add(
        box,
        "p",
        uiText("Run /lukas help to check the connection. Only assigned members can use approved agents."),
      );
      add(
        box,
        "div",
        uiText("/lukas knowledge What does the project brief say?\n/lukas gruppe knowledge,analyst Compare the proposals."),
        "result",
      );
      if (state.user.role !== "owner") continue;
      const l = add(box, "p", undefined, "row");
      add(l, "a", uiText("1. Download manifest")).href = "/slack-manifest.yaml";
      const slack = add(l, "a", uiText("2. Create Slack app ↗"));
      slack.href = "https://api.slack.com/apps";
      slack.target = "_blank";
      slack.rel = "noreferrer";
      add(
        box,
        "p",
        uiText("In Slack, select “From a manifest”, paste the YAML, create the app and install it in the correct workspace. Then enter each person's Slack member ID under Team. Remove all mappings before changing workspaces."),
      );
    }
    if (k === "mcp" && status.local)
      add(
        box,
        "p",
        uiText("Internal MCP search uses only documents you can access."),
      );
    if (k === "mcp" && status.reconnect && state.writable)
      button(box, uiText("Disconnect"), () => submit("disconnect"), true);
    if (k === "mcp" && !state.mcpServers.length) {
      add(
        box,
        "p",
        uiText("No external server has been approved. The operator sets the HTTPS address and permitted read tool in ENTERPRISE_MCP_SERVERS."),
      );
      continue;
    }
    if (status.configured && !status.local) {
      if (k !== "slack") button(box, uiText("Test connection"), () => submit("test"));
      if (!status.managed)
        button(box, uiText("Disconnect"), () => submit("disconnect"), true);
      continue;
    }
    if (!state.writable) {
      add(
        box,
        "p",
        uiText("The operator must first configure the encryption key."),
      );
      continue;
    }
    if (k === "slack") {
      field("team", uiText("Workspace ID (T…)"));
      field("app", uiText("App ID (A…)"));
      field("secret", "Signing Secret", "password");
    }
    if (k === "mail") {
      add(
        box,
        "p",
        uiText("IMAP over TLS · Read-only inbox access. Use an approved test mailbox with an app password. Accounts requiring OAuth are unsupported."),
      );
      field("host", uiText("IMAP server"), "text", state.hosts);
      field("login", uiText("Email address"), "email");
      field("secret", uiText("App password"), "password");
    }
    if (k === "project" || k === "meeting") {
      field(
        "ids",
        k === "project"
          ? uiText("ClickUp list IDs, separated by commas")
          : uiText("Fathom recording IDs, separated by commas"),
      );
      field("secret", uiText("API token"), "password");
      add(
        box,
        "p",
        uiText("Up to five IDs. The query covers the first page of results."),
        "small",
      );
    }
    if (k === "mcp") {
      field("name", uiText("MCP server"), "text", state.mcpServers);
      field("secret", uiText("Personal access token"), "password");
    }
    button(
      box,
      k === "slack" ? uiText("Set up Slack") : uiText("Check and connect"),
      () => submit("connect"),
    );
  }
}
