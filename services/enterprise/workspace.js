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
    throw Error("Sitzung beendet");
  }
  if (!r.ok) throw Error(j.error || "Anfrage fehlgeschlagen");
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
  if (!u) return "Verbrauch nicht gemessen";
  return (
    Object.entries(u)
      .filter(([k, v]) => typeof v === "number")
      .map(([k, v]) => k + ": " + v.toLocaleString("de-DE"))
      .join(" · ") || "Verbrauch nicht gemessen"
  );
}
function render() {
  const owner = state.user.role === "owner";
  // Admins verwalten Mitarbeiterkonten im Rahmen ihrer eigenen Rechte.
  const manager = owner || state.user.role === "admin";
  $("identity").textContent =
    state.user.name +
    " · " +
    state.user.role +
    (state.user.trial
      ? " · Testzugang bis " +
        new Date(state.user.expiresAt).toLocaleString("de-DE")
      : "");
  $("teamNav").hidden = !manager;
  const adminOption = $("personRole").querySelector('option[value="admin"]');
  if (adminOption) adminOption.hidden = adminOption.disabled = !owner;
  if (!owner) $("personRole").value = "employee";
  $("upload").hidden = !owner;
  empty($("stats"));
  for (const [title, value, detail] of [
    ["Agenten", state.agents.length, "Individuell freigegeben"],
    ["Wissen", state.docs.length, "Tatsächliche Quellen"],
    [
      "Heute übrig",
      Math.max(0, Math.min(10 - state.usage.own, 40 - state.usage.total)),
      "Eigene Aufträge",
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
    add($("documents"), "p", "Noch keine Dokumente importiert.", "notice");
  for (const d of state.docs) {
    const row = entry($("documents"), d.title, d.source);
    if (owner) {
      const b = add(row, "button", "Entfernen", "secondary");
      b.onclick = async () => {
        if (confirm("Dieses Dokument aus dem Company Brain entfernen?"))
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
      name === "knowledge" ? "Markdown-Index" : connectionLabel(name),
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
        new Date(r.created_at).toLocaleString("de-DE"),
      ].join(" | "),
    );
  if (!state.runs.length) add($("runs"), "p", "Noch keine Aufträge.", "notice");
  // Nur die Geschäftsführung sieht den Sicherungsstand. Älter als 26 Stunden
  // heißt: die tägliche Sicherung läuft nicht.
  $("backupState").hidden = !state.backups;
  if (state.backups) {
    const b = state.backups,
      at = (x) => (x ? new Date(x).toLocaleString("de-DE") : "nie");
    const stale = !b.last || Date.now() - new Date(b.last) > 26 * 3600e3;
    $("backupLine").textContent =
      "Letzte Sicherung: " + at(b.last) +
      " · geprüft: " + at(b.verified) +
      " · Probe-Wiederherstellung: " + at(b.restored) +
      " · " + b.count + " aufbewahrt" +
      (stale ? " · Achtung: keine Sicherung in den letzten 26 Stunden" : "");
    $("backupLine").className = stale ? "error" : "notice";
  }
  empty($("actions"));
  const STATUS = {
    vorgeschlagen: "wartet auf Freigabe",
    abgelehnt: "abgelehnt",
    reserviert: "läuft",
    erfolgreich: "ausgeführt",
    fehlgeschlagen: "fehlgeschlagen",
    unklar: "unklar: Stand prüfen",
    geklaert: "geklärt",
  };
  for (const a of state.actions ?? []) {
    const d = entry(
      $("actions"),
      "#" + a.id + " " + a.summary,
      [
        STATUS[a.status] ?? a.status,
        a.user_id === state.user.id ? "Dein Vorschlag" : "von " + a.user_id,
        new Date(a.created_at).toLocaleString("de-DE"),
      ].join(" · "),
    );
    d.dataset.status = a.status;
    const row = add(d, "div", undefined, "row");
    if (a.status === "vorgeschlagen" && a.user_id === state.user.id)
      button(row, "Freigeben und ausführen", async () => {
        const r = await api("/api/actions/decide", { id: a.id, approve: true });
        notify("Aktion #" + a.id + ": " + (STATUS[r.status] ?? r.status));
        await load();
      });
    if (a.status === "vorgeschlagen" && (a.user_id === state.user.id || state.user.role === "owner"))
      button(row, "Ablehnen", async () => {
        await api("/api/actions/decide", { id: a.id, approve: false });
        await load();
      }, true);
    if (a.status === "unklar" && state.user.role === "owner")
      button(row, "Als geklärt markieren", async () => {
        await api("/api/actions/resolve", { id: a.id });
        await load();
      }, true);
  }
  if (!(state.actions ?? []).length)
    add($("actions"), "p", "Keine Vorschläge.", "notice");
  empty($("events"));
  for (const e of state.events)
    entry(
      $("events"),
      e.event,
      e.agent +
        " · " +
        (e.user_id || "unbekannt") +
        " · " +
        new Date(e.created_at).toLocaleString("de-DE"),
    );
  empty($("people"));
  empty($("newGrants"));
  empty($("docUsers"));
  if (manager) {
    for (const a of state.catalog)
      check(
        $("newGrants"),
        a.id,
        a.title,
        ["knowledge", "analyst", "writer"].includes(a.id),
      );
    for (const u of state.users) {
      if (owner && u.role !== "owner" && u.active && Date.parse(u.expires_at) > Date.now())
        check($("docUsers"), u.id, u.name, false);
      // Admins sehen Admins und Geschäftsführung, ändern aber nur Mitarbeiter.
      const editable = owner ? true : u.role === "employee";
      const row = entry($("people"), u.name, u.id + " · " + u.role);
      if (u.trial_48h)
        add(
          row,
          "div",
          u.activated_at
            ? "Testzugang bis " + new Date(u.expires_at).toLocaleString("de-DE")
            : "48 Stunden ab erster Anmeldung · noch nicht gestartet",
          "small",
        );
      const roles = el("select");
      for (const v of u.id === "owner" ? ["owner"] : owner ? ["admin", "employee"] : editable ? ["employee"] : [u.role]) {
        const o = add(roles, "option", v);
        o.value = v;
        o.selected = v === u.role;
      }
      row.append(roles);
      const g = add(row, "div");
      for (const a of owner ? state.catalog : state.catalog.concat(u.agents.filter((x) => !state.catalog.some((c) => c.id === x)).map((x) => ({ id: x, title: x }))))
        check(g, a.id, a.title, u.agents.includes(a.id));
      const active = check(row, "active", "Aktiv", u.active);
      const slack = el("input");
      slack.placeholder = "Slack-Mitglieds-ID";
      slack.setAttribute("aria-label", "Slack-ID für " + u.name);
      slack.value = u.slack_id || "";
      row.append(slack);
      const b = add(row, "button", "Rechte speichern", "secondary");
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
          notify("Rechte gespeichert.");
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
      ? "Persönlicher Testschlüssel: " + r.token
      : "Konto angelegt. Die Person meldet sich mit ihrem Microsoft-Konto an.";
    await load();
  });
$("importDocs").onclick = () =>
  act(async () => {
    const roles = selected($("docRoles")),
      userIds = selected($("docUsers"));
    const input = $("docfile"), submit = $("importDocs");
    if (submit.disabled) return;
    const files = Array.from(input.files);
    if (!files.length) throw Error("Bitte Datei wählen.");
    if (files.length > 100) throw Error("Bitte höchstens 100 Dateien gleichzeitig auswählen.");
    const known = new Map(state.docs.map(d => [d.source, {id: d.id, revision: d.revision}]));
    if (new Set(files.map(f => f.name)).size !== files.length)
      throw Error("Mehrere Dateien haben denselben Namen. Bitte vor dem Import umbenennen.");
    submit.disabled = input.disabled = true;
    try {
      const documents = [];
      let bytes = 0;
      for (const f of files) {
        bytes += f.size;
        if (f.size > 100000 || !/[.](md|txt|markdown)$/i.test(f.name))
          throw Error("Bitte nur Markdown- oder Textdateien bis 100 kB wählen.");
        if (bytes > 650000) throw Error("Bitte die Auswahl auf mehrere Importe aufteilen.");
        let content;
        try {
          content = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
        } catch {
          throw Error("Datei nicht als UTF-8 lesbar. Keine Dokumente importiert.");
        }
        if (!content.trim() || content.includes("\0"))
          throw Error("Leere oder binäre Datei. Keine Dokumente importiert.");
        const source = "obsidian:" + f.name;
        documents.push({ title: f.name, source, content, roles, userIds, expected: known.get(source) ?? null });
      }
      if (new Blob([JSON.stringify({ documents })]).size > 650000)
        throw Error("Bitte die Auswahl auf mehrere Importe aufteilen.");
      const replacements = documents.filter(d => d.expected).length;
      if (replacements && !confirm("Bei " + replacements + " vorhandenen Dokumenten werden Inhalt und Freigaben ersetzt. Fortfahren?"))
        return;
      const saved = await api("/api/docs/batch", { documents });
      if (saved.ids?.length !== files.length) throw Error("Importstatus unklar. Bitte Liste aktualisieren.");
      input.value = "";
      for (const box of document.querySelectorAll("#docRoles input, #docUsers input")) box.checked = false;
      try { await load(); }
      catch { throw Error("Import gespeichert. Liste bitte aktualisieren."); }
      notify(files.length === 1 ? "Dokument importiert." : files.length + " Dokumente importiert.");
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
  mail: "E-Mail",
  project: "ClickUp",
  meeting: "Fathom",
  slack: "Slack",
  mcp: "MCP",
};
const title = (k) => state.agents.find((a) => a.id === k)?.title || k;
const selectedSkill = (k) =>
  state.skills.find((s) => s.agent === k && s.active);
function connectionLabel(k) {
  const v = state.plugins[k];
  if (v?.local) return "Company Brain · intern";
  if (!v?.configured) return "Nicht verbunden";
  if (v.verified)
    return "Geprüft am " + new Date(v.verified).toLocaleDateString("de-DE");
  return k === "slack"
    ? "Bereit für /lukas help"
    : "Konfiguriert · Prüfung offen";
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
function showTab(k) {
  activeTab = k;
  for (const b of document.querySelectorAll("[data-jump]")) {
    $(b.dataset.jump).hidden = b.dataset.jump !== k || b.hidden;
    if (b.dataset.jump === k) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  $("stats").hidden = k !== "chat";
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
  $("signin").textContent = "Anmeldung läuft …";
  try {
    await load();
    $("login").hidden = true;
    $("workspace").hidden = false;
    $("logout").classList.remove("hidden");
    $("key").value = "";
  } catch (e) {
    token = "";
    $("loginError").textContent =
      e.message === "Anmeldung erforderlich"
        ? "Schlüssel ungültig oder abgelaufen. Bitte prüfe Deinen persönlichen Zugang."
        : e.message;
  } finally {
    $("signin").disabled = false;
    $("signin").textContent = "Anmelden";
  }
};
$("logout").onclick = async () => {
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
        "Anmeldung nicht möglich. Dein Microsoft-Konto ist keinem aktiven Zugang zugeordnet.";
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
    ? "Wähle zwei bis vier Agenten in der gewünschten Reihenfolge. Jeder liest die bisherigen Gruppenbeiträge. Der letzte fasst zusammen. Einzelchats bleiben getrennt."
    : "Wähle einen Agenten. Seine Modellwahl gilt auch für Gruppen und Slack.";
  const list = $("agentCards");
  empty(list);
  if (!keys.length) add(list, "p", "Noch keine Agenten freigegeben.");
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
        (selectedSkill(k)?.name || a.title),
    );
    add(
      b,
      "span",
      selectedSkill(k) ? a.title + " · Skill aktiv" : a.description,
    );
    add(
      b,
      "small",
      connected(k)
        ? state.settings[k] === "auto"
          ? "Automatisch"
          : (state.settings[k] || "Kein Modell").split(":").pop()
        : "Plugin einrichten",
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
        else return notify("Maximal vier Agenten auswählen.", true);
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
      ["auto", "Automatisch nach Aufgabe"],
      ...(state.settings[agent]?.startsWith("own:") &&
      !state.models.includes(state.settings[agent])
        ? [[state.settings[agent], "Modell nicht verfügbar · bitte neu wählen"]]
        : []),
      ...state.models.map((x) => [
        x,
        x.startsWith("own:")
          ? "Eigenes Konto · " + x.slice(4)
          : "Inklusive · " + x,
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
        ? "Du"
        : title(m.speaker || m.agent) +
            " · " +
            (m.model || "").split(":").pop(),
    );
    add(row, "div", m.body);
  }
  requestAnimationFrame(() => (stream.scrollTop = stream.scrollHeight));
  $("ask").textContent = groupMode
    ? "An die Gruppe (" + participants.length + ")"
    : "An " + (selectedSkill(agent)?.name || title(agent) || "Deinen Agenten");
  $("send").disabled =
    working ||
    !state.models.length ||
    (groupMode ? participants.length < 2 : !agent);
  $("send").textContent = working
    ? "Läuft …"
    : groupMode
      ? "Gruppenrunde starten"
      : !connected(agent)
        ? "Plugin einrichten"
        : "Senden";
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
    notify("Modell für " + title(agent) + " gespeichert.");
  });
$("clear").onclick = () =>
  act(async () => {
    if (
      confirm(
        "Alle eigenen Chatverläufe einschließlich Gruppen und Slack löschen?",
      )
    ) {
      await api("/api/history/clear", {});
      await load();
      $("runState").textContent = "Eigene Verläufe gelöscht.";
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
    ? participants.map(title).join(" → ") + " arbeiten …"
    : "Antwort wird erstellt …";
  try {
    const r = await api(
      "/api/run",
      groupMode ? { members: participants, query } : { agent, query },
    );
    $("prompt").value = "";
    $("runState").textContent = (r.replies || [r])
      .map((x) => x.agent + " · " + x.model + " · " + formatUsage(x.tokens))
      .join("\n");
    if (r.warning) notify(r.warning, true);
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
  const choices = state.agents.map((a) => [a.id, a.title]);
  opts($("skillAgent"), choices, $("skillAgent").value || agent);
  for (const s of state.skills) {
    const section = add(box, "div", undefined, "entry"),
      bar = add(section, "div", undefined, "row between");
    add(bar, "strong", s.name + " · " + title(s.agent));
    add(bar, "span", s.active ? "Aktiv" : "Inaktiv", "pill");
    const details = add(section, "details");
    add(details, "summary", "Anweisungen ansehen");
    add(details, "div", s.instructions, "result");
    const editor = add(section, "details");
    add(editor, "summary", "Version " + s.revision + " bearbeiten");
    const draft = add(editor, "textarea");
    draft.setAttribute("aria-label", "Anweisungen für " + s.name);
    draft.value = s.instructions;
    draft.maxLength = 12000;
    const change = async action => {
      if (!confirm("Die Änderung deaktiviert den Skill bis zur erneuten Prüfung. Fortfahren?")) return;
      await api("/api/skill", {
        action, id: s.id, revision: s.revision,
        raw: action === "revise" ? draft.value : undefined,
      });
      await load();
      notify("Version gespeichert. Vor dem Aktivieren bitte prüfen.");
    };
    button(editor, "Neue Version speichern", () => change("revise"));
    if (s.reversible) button(editor, "Vorige Version wiederherstellen", () => change("rollback"));
    const row = add(section, "div", undefined, "row");
    for (const [action, label] of [
      [
        s.active ? "disable" : "enable",
        s.active ? "Deaktivieren" : "Aktivieren",
      ],
      ["remove", "Entfernen"],
    ]) {
      button(
        row,
        label,
        async () => {
          if (action === "remove" && !confirm(s.name + " entfernen?")) return;
          if (
            action === "enable" &&
            selectedSkill(s.agent) &&
            !confirm("Bisherigen Skill für diesen Agenten deaktivieren?")
          )
            return;
          await api("/api/skill", { action, id: s.id, revision: s.revision });
          await load();
          notify("Skill aktualisiert.");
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
      throw Error("Bitte eine kleine Markdown-Datei wählen.");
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
    notify("Skill installiert. Mit Aktivieren schaltest Du ihn ein.");
  });
$("cancelBuild").onclick = () => $("wizard").close();
$("builder").onclick = $("openBuilder").onclick = () => {
  const root = $("steps");
  empty(root);
  $("wizard").showModal();
  const task = add(root, "div");
  add(task, "p", "Welche Aufgabe soll Dein Agent übernehmen?");
  const prompt = add(task, "textarea");
  prompt.placeholder = "Eigene Aufgabe beschreiben";
  const choices = add(task, "div", undefined, "row");
  for (const t of [
    "Angebote vergleichen",
    "E-Mails zusammenfassen",
    "Meeting-Protokoll erstellen",
    "Kundentexte schreiben",
  ])
    button(
      choices,
      t,
      () => {
        prompt.value = t;
      },
      true,
    );
  const next = button(task, "Weiter", () => {
    if (!prompt.value.trim()) {
      prompt.focus();
      return;
    }
    task.hidden = true;
    const source = add(root, "div");
    add(source, "p", "Welcher Spezialist liefert die Grundlage?");
    const base = add(source, "select");
    opts(
      base,
      state.agents.map((a) => [a.id, a.title]),
      agent,
    );
    add(source, "p", "Wie soll der Agent heißen?");
    const name = add(source, "input");
    name.maxLength = 64;
    name.value = prompt.value.slice(0, 40);
    add(source, "p", "Welches Ergebnis brauchst Du?");
    const format = add(source, "input");
    format.value = "Kurze Zusammenfassung und nächste Schritte";
    add(
      source,
      "p",
      "Der Builder erstellt ein persönliches Skill-Profil mit den Rechten und dem Modell des gewählten Agenten.",
      "small",
    );
    button(
      source,
      "Zurück",
      () => {
        source.remove();
        task.hidden = false;
      },
      true,
    );
    button(source, "Vorschau", () => {
      if (!name.value.trim()) return name.focus();
      $("skillAgent").value = base.value;
      $("skillName").value = name.value;
      $("skillText").value =
        "Aufgabe: " +
        prompt.value.trim() +
        "\nErgebnis: " +
        format.value +
        "\nNutze nur freigegebene Quellen. Frage bei fehlenden Angaben nach.";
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
          "Diese Verbindung trennen? Die zugehörigen Chatkontexte werden entfernt.",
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
            ? "Verbindung entfernt."
            : k === "slack"
              ? "Slack gespeichert. Jetzt /lukas help im Workspace ausführen."
              : "Verbindung erfolgreich geprüft.",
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
        "Mit /lukas help prüfst Du die Verbindung. Nur zugeordnete Mitglieder können freigegebene Agenten nutzen.",
      );
      add(
        box,
        "div",
        "/lukas knowledge Was steht im Projektbriefing?\n/lukas gruppe knowledge,analyst Vergleicht die Angebote.",
        "result",
      );
      if (state.user.role !== "owner") continue;
      const l = add(box, "p", undefined, "row");
      add(l, "a", "1. Manifest laden").href = "/slack-manifest.yaml";
      const slack = add(l, "a", "2. Slack-App erstellen ↗");
      slack.href = "https://api.slack.com/apps";
      slack.target = "_blank";
      slack.rel = "noreferrer";
      add(
        box,
        "p",
        "In Slack „From a manifest“ wählen, YAML einfügen, App erstellen und im richtigen Workspace installieren. Danach unter Team die Slack-Mitglieds-ID je Person eintragen. Bei einem Workspace-Wechsel zuerst alle Zuordnungen entfernen.",
      );
    }
    if (k === "mcp" && status.local)
      add(
        box,
        "p",
        "Die interne MCP-Suche nutzt ausschließlich Deine freigegebenen Dokumente.",
      );
    if (k === "mcp" && !state.mcpServers.length) {
      add(
        box,
        "p",
        "Noch kein externer Server freigegeben. Der Betreiber legt die HTTPS-Adresse und das erlaubte Lesewerkzeug in ENTERPRISE_MCP_SERVERS fest.",
      );
      continue;
    }
    if (status.configured && !status.local) {
      if (k !== "slack") button(box, "Verbindung testen", () => submit("test"));
      if (!status.managed)
        button(box, "Trennen", () => submit("disconnect"), true);
      continue;
    }
    if (!state.writable) {
      add(
        box,
        "p",
        "Der Betreiber muss zuerst den Verschlüsselungsschlüssel einrichten.",
      );
      continue;
    }
    if (k === "slack") {
      field("team", "Workspace-ID (T…)");
      field("app", "App-ID (A…)");
      field("secret", "Signing Secret", "password");
    }
    if (k === "mail") {
      add(
        box,
        "p",
        "IMAP über TLS · Nur Lesezugriff auf den Posteingang. Nutze ein freigegebenes Testpostfach mit App-Passwort. Konten mit verpflichtendem OAuth werden hier nicht unterstützt.",
      );
      field("host", "IMAP-Server", "text", state.hosts);
      field("login", "E-Mail-Adresse", "email");
      field("secret", "App-Passwort", "password");
    }
    if (k === "project" || k === "meeting") {
      field(
        "ids",
        k === "project"
          ? "ClickUp-Listen-IDs, mit Komma trennen"
          : "Fathom-Recording-IDs, mit Komma trennen",
      );
      field("secret", "API-Token", "password");
      add(
        box,
        "p",
        "Bis zu fünf IDs. Die Abfrage umfasst die erste Ergebnisseite.",
        "small",
      );
    }
    if (k === "mcp") {
      field("name", "MCP-Server", "text", state.mcpServers);
      field("secret", "Persönliches Zugriffstoken", "password");
    }
    button(
      box,
      k === "slack" ? "Slack einrichten" : "Prüfen und verbinden",
      () => submit("connect"),
    );
  }
}
