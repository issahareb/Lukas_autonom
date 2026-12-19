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
      // Mit Entra traegt das Cookie die Sitzung; der eigene Kopf schuetzt
      // schreibende Anfragen vor fremden Seiten.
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
    throw Error(uiText("Sitzung beendet"));
  }
  if (!r.ok && path.startsWith("/api/development")) throw Error(j.error);
  if (!r.ok) throw Error(uiError(j.error) || uiText("Anfrage fehlgeschlagen"));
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
  if (!u) return uiText("Verbrauch nicht gemessen");
  return (
    Object.entries(u)
      .filter(([k, v]) => typeof v === "number")
      .map(([k, v]) => k + ": " + v.toLocaleString(uiLocale))
      .join(" · ") || uiText("Verbrauch nicht gemessen")
  );
}
function render() {
  $("developmentNav").hidden = !state.development;
  if (!state.development && activeTab === "development") activeTab = "chat";
  const owner = state.user.role === "owner";
  // Admins verwalten Mitarbeiterkonten im Rahmen ihrer eigenen Rechte.
  const manager = owner || state.user.role === "admin";
  const { runsPerUserDay, totalRunsPerDay, maxModelRounds } = state.limits;
  $("usageLimits").textContent = uiText("Testbetrieb: {gesamt} Aufträge pro Tag insgesamt, {eigene} pro Benutzer, bis zu {runden} Modellrunden pro Auftrag. Jeder Gruppenbeitrag zählt als eigener Auftrag. Die Verbindung zu externen Diensten prüfst Du unter Plugins.", {
    eigene: runsPerUserDay, gesamt: totalRunsPerDay, runden: maxModelRounds,
  });
  $("identity").textContent =
    (state.user.id === "owner" ? uiText(state.user.name) : state.user.name) +
    " · " +
    roleLabel(state.user.role) +
    (state.user.trial
      ? uiText(" · Testzugang bis ") +
        new Date(state.user.expiresAt).toLocaleString(uiLocale)
      : "");
  $("teamNav").hidden = !manager;
  const capacity = manager && state.accountCapacity;
  $("accountCapacity").textContent = !capacity ? "" : capacity.limit === null
    ? uiText("Belegte Konten: {v1} · Keine feste Obergrenze", { v1: capacity.used })
    : uiText("Belegte Konten: {v1} von {v2} · Inklusive Geschäftsführung und offener Testzugänge", { v1: capacity.used, v2: capacity.limit });
  $("invite").disabled = !!capacity && capacity.limit !== null && capacity.used >= capacity.limit;
  const adminOption = $("personRole").querySelector('option[value="admin"]');
  if (adminOption) adminOption.hidden = adminOption.disabled = !owner;
  if (!owner) $("personRole").value = "employee";
  $("upload").hidden = !owner;
  empty($("stats"));
  for (const [title, value, detail] of [
    [uiText("Agenten"), state.agents.length, uiText("Individuell freigegeben")],
    [uiText("Wissen"), state.docs.length, uiText("Tatsächliche Quellen")],
    [
      uiText("Heute übrig"),
      Math.max(0, Math.min(runsPerUserDay - state.usage.own, totalRunsPerDay - state.usage.total)),
      uiText("Eigene Aufträge"),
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
    add($("documents"), "p", uiText("Noch keine Dokumente importiert."), "notice");
  for (const d of state.docs) {
    const row = entry($("documents"), d.title, d.source);
    if (owner) {
      const b = add(row, "button", uiText("Entfernen"), "secondary");
      b.onclick = async () => {
        if (confirm(uiText("Dieses Dokument aus dem Company Brain entfernen?")))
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
      name === "knowledge" ? uiText("Markdown-Index") : connectionLabel(name),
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
  if (!state.runs.length) add($("runs"), "p", uiText("Noch keine Aufträge."), "notice");
  // Nur die Geschäftsführung sieht den Sicherungsstand. Älter als 26 Stunden
  // heißt: die tägliche Sicherung läuft nicht.
  $("backupState").hidden = !state.backups;
  if (state.backups) {
    const b = state.backups,
      at = (x) => (x ? new Date(x).toLocaleString(uiLocale) : uiText("nie"));
    const stale = !b.last || Date.now() - new Date(b.last) > 26 * 3600e3;
    $("backupLine").textContent =
      uiText("Letzte Sicherung: ") + at(b.last) +
      uiText(" · geprüft: ") + at(b.verified) +
      uiText(" · Probe-Wiederherstellung: ") + at(b.restored) +
      uiText(" · {count} aufbewahrt", { count: b.count }) +
      (stale ? uiText(" · Achtung: keine Sicherung in den letzten 26 Stunden") : "");
    $("backupLine").className = stale ? "error" : "notice";
  }
  empty($("actions"));
  const STATUS = {
    vorgeschlagen: uiText("wartet auf Freigabe"),
    abgelehnt: uiText("abgelehnt"),
    reserviert: uiText("läuft"),
    erfolgreich: uiText("ausgeführt"),
    fehlgeschlagen: uiText("fehlgeschlagen"),
    unklar: uiText("unklar: Stand prüfen"),
    geklaert: uiText("geklärt"),
  };
  for (const a of state.actions ?? []) {
    const d = entry(
      $("actions"),
      "#" + a.id + " " + a.summary,
      [
        STATUS[a.status] ?? a.status,
        a.user_id === state.user.id ? uiText("Dein Vorschlag") : uiText("von ") + a.user_id,
        new Date(a.created_at).toLocaleString(uiLocale),
      ].join(" · "),
    );
    d.dataset.status = a.status;
    const row = add(d, "div", undefined, "row");
    if (a.status === "vorgeschlagen" && a.user_id === state.user.id)
      button(row, uiText("Freigeben und ausführen"), async () => {
        const r = await api("/api/actions/decide", { id: a.id, approve: true });
        notify(uiText("Aktion #") + a.id + ": " + (STATUS[r.status] ?? r.status));
        await load();
      });
    if (a.status === "vorgeschlagen" && (a.user_id === state.user.id || state.user.role === "owner"))
      button(row, uiText("Ablehnen"), async () => {
        await api("/api/actions/decide", { id: a.id, approve: false });
        await load();
      }, true);
    if (a.status === "unklar" && state.user.role === "owner")
      button(row, uiText("Als geklärt markieren"), async () => {
        await api("/api/actions/resolve", { id: a.id });
        await load();
      }, true);
  }
  if (!(state.actions ?? []).length)
    add($("actions"), "p", uiText("Keine Vorschläge."), "notice");
  empty($("events"));
  for (const e of state.events)
    entry(
      $("events"),
      e.event,
      e.agent +
        " · " +
        (e.user_id || uiText("unbekannt")) +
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
      if (owner && u.role !== "owner" && u.active && Date.parse(u.expires_at) > Date.now())
        check($("docUsers"), u.id, u.name, false);
      // Admins sehen Admins und Geschäftsführung, ändern aber nur Mitarbeiter.
      const editable = owner ? true : u.role === "employee";
      const row = entry($("people"), u.id === "owner" ? uiText(u.name) : u.name, u.id + " · " + roleLabel(u.role));
      if (u.trial_48h)
        add(
          row,
          "div",
          u.activated_at
            ? uiText("Testzugang bis ") + new Date(u.expires_at).toLocaleString(uiLocale)
            : uiText("48 Stunden ab erster Anmeldung · noch nicht gestartet"),
          "small",
        );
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
      const active = check(row, "active", uiText("Aktiv"), u.active);
      const slack = el("input");
      slack.placeholder = uiText("Slack-Mitglieds-ID");
      slack.setAttribute("aria-label", uiText("Slack-ID für ") + u.name);
      slack.value = u.slack_id || "";
      row.append(slack);
      const b = add(row, "button", uiText("Rechte speichern"), "secondary");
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
          notify(uiText("Rechte gespeichert."));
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
        // Agenten außerhalb der eigenen Rechte kann ein Admin nicht ändern.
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
      ? uiText("Persönlicher Testschlüssel: ") + r.token
      : uiText("Konto angelegt. Die Person meldet sich mit ihrem Microsoft-Konto an.");
    await load();
  });
$("importDocs").onclick = () =>
  act(async () => {
    const roles = selected($("docRoles")),
      userIds = selected($("docUsers"));
    const input = $("docfile"), submit = $("importDocs");
    if (submit.disabled) return;
    const files = Array.from(input.files);
    if (!files.length) throw Error(uiText("Bitte Datei wählen."));
    if (files.length > 100) throw Error(uiText("Bitte höchstens 100 Dateien gleichzeitig auswählen."));
    const known = new Map(state.docs.map(d => [d.source, {id: d.id, revision: d.revision}]));
    if (new Set(files.map(f => f.name)).size !== files.length)
      throw Error(uiText("Mehrere Dateien haben denselben Namen. Bitte vor dem Import umbenennen."));
    submit.disabled = input.disabled = true;
    try {
      const documents = [];
      let bytes = 0;
      for (const f of files) {
        bytes += f.size;
        if (f.size > 100000 || !/[.](md|txt|markdown)$/i.test(f.name))
          throw Error(uiText("Bitte nur Markdown- oder Textdateien bis 100 kB wählen."));
        if (bytes > 650000) throw Error(uiText("Bitte die Auswahl auf mehrere Importe aufteilen."));
        let content;
        try {
          content = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
        } catch {
          throw Error(uiText("Datei nicht als UTF-8 lesbar. Keine Dokumente importiert."));
        }
        if (!content.trim() || content.includes("\0"))
          throw Error(uiText("Leere oder binäre Datei. Keine Dokumente importiert."));
        const source = "obsidian:" + f.name;
        documents.push({ title: f.name, source, content, roles, userIds, expected: known.get(source) ?? null });
      }
      if (new Blob([JSON.stringify({ documents })]).size > 650000)
        throw Error(uiText("Bitte die Auswahl auf mehrere Importe aufteilen."));
      const replacements = documents.filter(d => d.expected).length;
      if (replacements && !confirm(uiText("Bei ") + replacements + uiText(" vorhandenen Dokumenten werden Inhalt und Freigaben ersetzt. Fortfahren?")))
        return;
      const saved = await api("/api/docs/batch", { documents });
      if (saved.ids?.length !== files.length) throw Error(uiText("Importstatus unklar. Bitte Liste aktualisieren."));
      input.value = "";
      for (const box of document.querySelectorAll("#docRoles input, #docUsers input")) box.checked = false;
      try { await load(); }
      catch { throw Error(uiText("Import gespeichert. Liste bitte aktualisieren.")); }
      notify(files.length === 1 ? uiText("Dokument importiert.") : files.length + uiText(" Dokumente importiert."));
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
  mail: uiText("E-Mail"),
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
  if (v?.local) return uiText("Company Brain · intern");
  if (!v?.configured) return uiText("Nicht verbunden");
  if (v.verified)
    return uiText("Geprüft am ") + new Date(v.verified).toLocaleDateString(uiLocale);
  return k === "slack"
    ? uiText("Bereit für /lukas help")
    : uiText("Konfiguriert · Prüfung offen");
}
function notify(text, bad = false) {
  $("notice").hidden = !text;
  $("notice").textContent = text;
  $("notice").className = bad ? "error" : "";
}
async function load() {
  state = await api("/api/state");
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
  $("signin").textContent = uiText("Anmeldung läuft …");
  try {
    await load();
    $("login").hidden = true;
    $("workspace").hidden = false;
    $("logout").classList.remove("hidden");
    $("key").value = "";
  } catch (e) {
    token = "";
    $("loginError").textContent =
      e.message === uiText("Anmeldung erforderlich")
        ? uiText("Schlüssel ungültig oder abgelaufen. Bitte prüfe Deinen persönlichen Zugang.")
        : e.message;
  } finally {
    $("signin").disabled = false;
    $("signin").textContent = uiText("Anmelden");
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
// Mit Entra: Schlüsselformular aus, Microsoft-Anmeldung an, und eine
// bestehende Sitzung (Cookie) gleich verwenden.
void (async () => {
  try {
    const h = await (await fetch("/health", { cache: "no-store" })).json();
    sso = h.sso === true;
    if (!sso) return;
    $("access").hidden = true;
    $("entraLogin").hidden = false;
    for (const x of document.querySelectorAll(".key-only")) x.hidden = true;
    $("personEntra").hidden = false;
    if (new URLSearchParams(location.search).has("anmeldung"))
      $("entraError").textContent =
        uiText("Anmeldung nicht möglich. Dein Microsoft-Konto ist keinem aktiven Zugang zugeordnet.");
    try {
      await load();
      signedIn();
    } catch {
      /* keine Sitzung: Anmeldeknopf bleibt sichtbar */
    }
  } catch {
    /* ohne Statusabfrage bleibt die Schlüsselanmeldung */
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
    ? uiText("Wähle zwei bis vier Agenten in der gewünschten Reihenfolge. Jeder liest die bisherigen Gruppenbeiträge. Der letzte fasst zusammen. Einzelchats bleiben getrennt.")
    : uiText("Wähle einen Agenten. Seine Modellwahl gilt auch für Gruppen und Slack.");
  const list = $("agentCards");
  empty(list);
  if (!keys.length) add(list, "p", uiText("Noch keine Agenten freigegeben."));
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
      selectedSkill(k) ? uiText(a.title) + uiText(" · Skill aktiv") : uiText(a.description),
    );
    add(
      b,
      "small",
      connected(k)
        ? state.settings[k] === "auto"
          ? uiText("Automatisch")
          : (state.settings[k] || uiText("Kein Modell")).split(":").pop()
        : uiText("Plugin einrichten"),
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
        else return notify(uiText("Maximal vier Agenten auswählen."), true);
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
      ["auto", uiText("Automatisch nach Aufgabe")],
      ...(state.settings[agent]?.startsWith("own:") &&
      !state.models.includes(state.settings[agent])
        ? [[state.settings[agent], uiText("Modell nicht verfügbar · bitte neu wählen")]]
        : []),
      ...state.models.map((x) => [
        x,
        x.startsWith("own:")
          ? uiText("Eigenes Konto · ") + x.slice(4)
          : uiText("Inklusive · ") + x,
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
        ? uiText("Du")
        : title(m.speaker || m.agent) +
            " · " +
            (m.model || "").split(":").pop(),
    );
    add(row, "div", m.body);
  }
  requestAnimationFrame(() => (stream.scrollTop = stream.scrollHeight));
  $("ask").textContent = groupMode
    ? uiText("An die Gruppe (") + participants.length + ")"
    : uiText("An ") + (selectedSkill(agent)?.name || title(agent) || uiText("Deinen Agenten"));
  $("send").disabled =
    working ||
    !state.models.length ||
    (groupMode ? participants.length < 2 : !agent);
  $("send").textContent = working
    ? uiText("Läuft …")
    : groupMode
      ? uiText("Gruppenrunde starten")
      : !connected(agent)
        ? uiText("Plugin einrichten")
        : uiText("Senden");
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
    notify(uiText("Modell für ") + title(agent) + uiText(" gespeichert."));
  });
$("clear").onclick = () =>
  act(async () => {
    if (
      confirm(
        uiText("Alle eigenen Chatverläufe einschließlich Gruppen und Slack löschen?"),
      )
    ) {
      await api("/api/history/clear", {});
      await load();
      $("runState").textContent = uiText("Eigene Verläufe gelöscht.");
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
    ? participants.map(title).join(" → ") + uiText(" arbeiten …")
    : uiText("Antwort wird erstellt …");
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
    add(bar, "span", s.active ? uiText("Aktiv") : uiText("Inaktiv"), "pill");
    const details = add(section, "details");
    add(details, "summary", uiText("Anweisungen ansehen"));
    add(details, "div", s.instructions, "result");
    const editor = add(section, "details");
    add(editor, "summary", uiText("Version {version} bearbeiten", { version: s.revision }));
    const draft = add(editor, "textarea");
    draft.setAttribute("aria-label", uiText("Anweisungen für ") + s.name);
    draft.value = s.instructions;
    draft.maxLength = 12000;
    const change = async action => {
      if (!confirm(uiText("Die Änderung deaktiviert den Skill bis zur erneuten Prüfung. Fortfahren?"))) return;
      await api("/api/skill", {
        action, id: s.id, revision: s.revision,
        raw: action === "revise" ? draft.value : undefined,
      });
      await load();
      notify(uiText("Version gespeichert. Vor dem Aktivieren bitte prüfen."));
    };
    button(editor, uiText("Neue Version speichern"), () => change("revise"));
    if (s.reversible) button(editor, uiText("Vorige Version wiederherstellen"), () => change("rollback"));
    const row = add(section, "div", undefined, "row");
    for (const [action, label] of [
      [
        s.active ? "disable" : "enable",
        s.active ? uiText("Deaktivieren") : uiText("Aktivieren"),
      ],
      ["remove", uiText("Entfernen")],
    ]) {
      button(
        row,
        label,
        async () => {
          if (action === "remove" && !confirm(uiText("„{name}“ entfernen?", { name: s.name }))) return;
          if (
            action === "enable" &&
            selectedSkill(s.agent) &&
            !confirm(uiText("Bisherigen Skill für diesen Agenten deaktivieren?"))
          )
            return;
          await api("/api/skill", { action, id: s.id, revision: s.revision });
          await load();
          notify(uiText("Skill aktualisiert."));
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
      throw Error(uiText("Bitte eine kleine Markdown-Datei wählen."));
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
    notify(uiText("Skill installiert. Mit Aktivieren schaltest Du ihn ein."));
  });
$("cancelBuild").onclick = () => $("wizard").close();
$("builder").onclick = $("openBuilder").onclick = () => {
  const root = $("steps");
  empty(root);
  $("wizard").showModal();
  const task = add(root, "div");
  add(task, "p", uiText("Welche Aufgabe soll Dein Agent übernehmen?"));
  const prompt = add(task, "textarea");
  prompt.placeholder = uiText("Eigene Aufgabe beschreiben");
  const choices = add(task, "div", undefined, "row");
  for (const t of [
    uiText("Angebote vergleichen"),
    uiText("E-Mails zusammenfassen"),
    uiText("Meeting-Protokoll erstellen"),
    uiText("Kundentexte schreiben"),
  ])
    button(
      choices,
      t,
      () => {
        prompt.value = t;
      },
      true,
    );
  const next = button(task, uiText("Weiter"), () => {
    if (!prompt.value.trim()) {
      prompt.focus();
      return;
    }
    task.hidden = true;
    const source = add(root, "div");
    add(source, "p", uiText("Welcher Spezialist liefert die Grundlage?"));
    const base = add(source, "select");
    opts(
      base,
      state.agents.map((a) => [a.id, uiText(a.title)]),
      agent,
    );
    add(source, "p", uiText("Wie soll der Agent heißen?"));
    const name = add(source, "input");
    name.maxLength = 64;
    name.value = prompt.value.slice(0, 40);
    add(source, "p", uiText("Welches Ergebnis brauchst Du?"));
    const format = add(source, "input");
    format.value = uiText("Kurze Zusammenfassung und nächste Schritte");
    add(
      source,
      "p",
      uiText("Der Builder erstellt ein persönliches Skill-Profil mit den Rechten und dem Modell des gewählten Agenten."),
      "small",
    );
    button(
      source,
      uiText("Zurück"),
      () => {
        source.remove();
        task.hidden = false;
      },
      true,
    );
    button(source, uiText("Vorschau"), () => {
      if (!name.value.trim()) return name.focus();
      $("skillAgent").value = base.value;
      $("skillName").value = name.value;
      $("skillText").value =
        uiText("Aufgabe: ") +
        prompt.value.trim() +
        uiText("\nErgebnis: ") +
        format.value +
        uiText("\nNutze nur freigegebene Quellen. Frage bei fehlenden Angaben nach.");
      $("wizard").close();
      showTab("skills");
      $("installer").open = true;
      $("skillText").focus();
    });
  });
};
function renderPlugins() {
  const list = $("integrations");
  empty(list);
  for (const k of ["slack", "mail", "project", "meeting", "mcp"]) {
    const status = state.plugins[k];
    if (!status) continue;
    const box = add(list, "details");
    box.open = status.configured && k === "slack" && !status.verified;
    const top = add(box, "summary");
    add(top, "strong", labels[k]);
    add(top, "span", connectionLabel(k), "pill");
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
          uiText("Diese Verbindung trennen? Die zugehörigen Chatkontexte werden entfernt."),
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
            ? uiText("Verbindung entfernt.")
            : k === "slack"
              ? uiText("Slack gespeichert. Jetzt /lukas help im Workspace ausführen.")
              : uiText("Verbindung erfolgreich geprüft."),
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
        uiText("Mit /lukas help prüfst Du die Verbindung. Nur zugeordnete Mitglieder können freigegebene Agenten nutzen."),
      );
      add(
        box,
        "div",
        uiText("/lukas knowledge Was steht im Projektbriefing?\n/lukas gruppe knowledge,analyst Vergleicht die Angebote."),
        "result",
      );
      if (state.user.role !== "owner") continue;
      const l = add(box, "p", undefined, "row");
      add(l, "a", uiText("1. Manifest laden")).href = "/slack-manifest.yaml";
      const slack = add(l, "a", uiText("2. Slack-App erstellen ↗"));
      slack.href = "https://api.slack.com/apps";
      slack.target = "_blank";
      slack.rel = "noreferrer";
      add(
        box,
        "p",
        uiText("In Slack „From a manifest“ wählen, YAML einfügen, App erstellen und im richtigen Workspace installieren. Danach unter Team die Slack-Mitglieds-ID je Person eintragen. Bei einem Workspace-Wechsel zuerst alle Zuordnungen entfernen."),
      );
    }
    if (k === "mcp" && status.local)
      add(
        box,
        "p",
        uiText("Die interne MCP-Suche nutzt ausschließlich Deine freigegebenen Dokumente."),
      );
    if (k === "mcp" && !state.mcpServers.length) {
      add(
        box,
        "p",
        uiText("Noch kein externer Server freigegeben. Der Betreiber legt die HTTPS-Adresse und das erlaubte Lesewerkzeug in ENTERPRISE_MCP_SERVERS fest."),
      );
      continue;
    }
    if (status.configured && !status.local) {
      if (k !== "slack") button(box, uiText("Verbindung testen"), () => submit("test"));
      if (!status.managed)
        button(box, uiText("Trennen"), () => submit("disconnect"), true);
      continue;
    }
    if (!state.writable) {
      add(
        box,
        "p",
        uiText("Der Betreiber muss zuerst den Verschlüsselungsschlüssel einrichten."),
      );
      continue;
    }
    if (k === "slack") {
      field("team", uiText("Workspace-ID (T…)"));
      field("app", uiText("App-ID (A…)"));
      field("secret", "Signing Secret", "password");
    }
    if (k === "mail") {
      add(
        box,
        "p",
        uiText("IMAP über TLS · Nur Lesezugriff auf den Posteingang. Nutze ein freigegebenes Testpostfach mit App-Passwort. Konten mit verpflichtendem OAuth werden hier nicht unterstützt."),
      );
      field("host", uiText("IMAP-Server"), "text", state.hosts);
      field("login", uiText("E-Mail-Adresse"), "email");
      field("secret", uiText("App-Passwort"), "password");
    }
    if (k === "project" || k === "meeting") {
      field(
        "ids",
        k === "project"
          ? uiText("ClickUp-Listen-IDs, mit Komma trennen")
          : uiText("Fathom-Recording-IDs, mit Komma trennen"),
      );
      field("secret", uiText("API-Token"), "password");
      add(
        box,
        "p",
        uiText("Bis zu fünf IDs. Die Abfrage umfasst die erste Ergebnisseite."),
        "small",
      );
    }
    if (k === "mcp") {
      field("name", uiText("MCP-Server"), "text", state.mcpServers);
      field("secret", uiText("Persönliches Zugriffstoken"), "password");
    }
    button(
      box,
      k === "slack" ? uiText("Slack einrichten") : uiText("Prüfen und verbinden"),
      () => submit("connect"),
    );
  }
}
