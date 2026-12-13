import { renderCockpit } from "/cockpit.js";
const $ = (id) => document.getElementById(id);
let state = null,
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
async function api(path, data, signal) {
  const r = await fetch(path, {
    signal,
    method: data === undefined ? "GET" : "POST",
    headers: {
      ...(data === undefined ? {} : { "content-type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
  });
  const j = await r.json();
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
  $("trialLabel").hidden = state.sso;
  $("entraId").hidden = !state.sso;
  const owner = state.user.role === "owner";
  $("identity").textContent = state.user.name + " · " + state.user.role;
  $("team").hidden = !owner;
  $("teamNav").hidden = !owner;
  $("upload").hidden = !owner;
  empty($("stats"));
  for (const [title, value, detail] of [
    ["Agenten", state.agents.length, "Individuell freigegeben"],
    ["Wissen", state.docs.length, "Tatsächliche Quellen"],
    ["Aufträge", state.runs.length, "Letzte 100 · eigener Zugriff"],
  ]) {
    const c = add($("stats"), "div", undefined, "card");
    add(c, "div", title, "sub");
    add(c, "div", value, "stat");
    add(c, "div", detail, "small");
  }
  if (!state.agents.some((a) => a.id === agent))
    agent = state.agents[0]?.id || null;
  renderCockpit({ state, agent, api, act, load });
  $("limits").textContent =
    state.limits.runsPerUserDay +
    " Aufträge je Person und Tag · " +
    state.limits.totalRunsPerDay +
    " insgesamt · " +
    state.limits.maxModelRounds +
    " Modellrunden. ";
  empty($("history"));
  for (const h of state.history.filter((h) => h.agent === agent))
    entry($("history"), h.role === "user" ? "Du" : agent, h.body);
  empty($("agentCards"));
  for (const a of state.agents) {
    const b = add(
      $("agentCards"),
      "button",
      a.title,
      "agentButton" + (a.id === agent ? " active" : ""),
    );
    add(b, "span", a.description);
    b.onclick = () => {
      agent = a.id;
      render();
    };
  }
  if (!state.agents.length)
    add($("agentCards"), "p", "Keine Agenten freigegeben.", "notice");
  const prev = $("model").value;
  empty($("model"));
  for (const [v, t] of [
    ["auto", "Automatische Auswahl"],
    ...state.models.map((x) => [x, x]),
  ]) {
    const o = add($("model"), "option", t);
    o.value = v;
  }
  if (state.models.includes(prev)) $("model").value = prev;
  const currentGrants = $("docAgents").childElementCount
    ? new Set(selected($("docAgents")))
    : null;
  empty($("docAgents"));
  for (const a of state.catalog.filter((a) => a.knowledge))
    check(
      $("docAgents"),
      a.id,
      a.title,
      currentGrants ? currentGrants.has(a.id) : a.id === "knowledge",
    );
  empty($("documents"));
  if (!state.docs.length)
    add($("documents"), "p", "Noch keine Dokumente importiert.", "notice");
  for (const d of state.docs) {
    const row = entry($("documents"), d.title, d.source + " · v" + d.version);
    const dl = add(row, "button", "Markdown", "secondary");
    dl.onclick = () =>
      act(async () => {
        const doc = await api("/api/export", { id: d.id });
        const link = el("a");
        link.href = URL.createObjectURL(
          new Blob([doc.content], { type: "text/markdown" }),
        );
        link.download = doc.title.endsWith(".md")
          ? doc.title
          : doc.title + ".md";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      });
    if (owner) {
      const b = add(row, "button", "Entfernen", "secondary");
      b.onclick = async () => {
        if (confirm("Dieses Dokument aus dem Company Brain entfernen?"))
          await act(async () => {
            await api("/api/docs/delete", { id: d.id });
            await load();
          });
      };
    }
  }
  empty($("connections"));
  for (const [name, value] of Object.entries({
    ...state.connections,
    slack: state.slack,
  })) {
    const c = add($("connections"), "div", undefined, "card");
    add(c, "h3", name);
    add(
      c,
      "span",
      name === "knowledge"
        ? "Markdown-Index"
        : value
          ? "Konfiguriert · Test ausstehend"
          : "Nicht verbunden",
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
  if (owner) {
    for (const a of state.catalog)
      check(
        $("newGrants"),
        a.id,
        a.title,
        ["knowledge", "analyst", "writer"].includes(a.id),
      );
    for (const u of state.users) {
      if (u.id !== "owner") check($("docUsers"), u.id, u.name, false);
      const row = entry(
        $("people"),
        u.name,
        u.id +
          " · " +
          u.role +
          " · " +
          (u.trial_48h
            ? u.activated_at
              ? "Test bis " + new Date(u.expires_at).toLocaleString("de-DE")
              : "48h · noch nicht gestartet"
            : u.activated_at
              ? "aktiviert"
              : u.delivery),
      );
      const renew = add(row, "button", "Code erneuern", "secondary");
      renew.hidden = state.sso || u.trial_48h;
      renew.onclick = () =>
        act(async () => {
          if (
            confirm(
              "Alle Sitzungen dieser Person beenden und neuen Code ausstellen?",
            )
          ) {
            const r = await api("/api/reinvite", { id: u.id });
            $("tokenOut").textContent = r.token || r.delivery;
            if (u.id !== "owner") await load();
          }
        });
      const roles = el("select");
      for (const v of u.id === "owner" ? ["owner"] : ["admin", "employee"]) {
        const o = add(roles, "option", v);
        o.value = v;
        o.selected = v === u.role;
      }
      row.append(roles);
      const g = add(row, "div");
      for (const a of state.catalog)
        check(g, a.id, a.title, u.agents.includes(a.id));
      const active = check(row, "active", "Aktiv", u.active);
      const slack = el("input");
      slack.placeholder = "Slack-Mitglieds-ID";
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
        });
      if (u.trial_48h) roles.disabled = true;
      if (u.id === "owner") {
        roles.disabled = true;
        active.disabled = true;
        for (const x of g.querySelectorAll("input")) x.disabled = true;
      }
    }
  }
  $("send").disabled = !agent || !state.models.length;
}
async function load() {
  state = await api("/api/state");
  render();
}
async function act(fn) {
  try {
    await fn();
  } catch (e) {
    $("runState").textContent = e.message;
    alert(e.message);
  }
}
$("signin").onclick = async () => {
  if ($("signin").disabled) return;
  $("signin").disabled = true;
  $("loginError").textContent = "";
  try {
    if ($("key").value)
      await api("/api/activate", { code: $("key").value.trim() });
    await load();
    $("login").hidden = true;
    $("workspace").hidden = false;
    $("logout").classList.remove("hidden");
    $("key").value = "";
  } catch (e) {
    $("loginError").textContent = e.message;
  } finally {
    $("signin").disabled = false;
  }
};
$("logout").onclick = () =>
  act(async () => {
    await api("/api/logout", {});
    location.reload();
  });
$("refresh").onclick = () => act(load);
document.querySelectorAll("[data-jump]").forEach(
  (b) =>
    (b.onclick = () => {
      document
        .querySelectorAll("[data-jump]")
        .forEach((x) => x.removeAttribute("aria-current"));
      b.setAttribute("aria-current", "page");
      $(b.dataset.jump).scrollIntoView({ behavior: "smooth" });
    }),
);
const theme = $("themeToggle");
try {
  document.documentElement.dataset.theme =
    localStorage.getItem("enterpriseTheme") || "light";
} catch {}
theme.onclick = () => {
  const t =
    document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem("enterpriseTheme", t);
  } catch {}
};
let request;
$("stop").onclick = () => request?.abort();
$("send").onclick = async () => {
  const p = $("prompt").value.trim();
  if (!p || request) return;
  request = new AbortController();
  $("stop").hidden = false;
  $("send").disabled = true;
  $("runState").textContent = "Echter Modellaufruf läuft …";
  $("response").textContent = "Der Agent verarbeitet den Auftrag.";
  try {
    const r = await api(
      "/api/run",
      { agent, query: p, model: $("model").value },
      request.signal,
    );
    $("response").textContent = r.answer;
    $("runState").textContent =
      r.provider +
      ":" +
      r.model +
      " · " +
      formatUsage(r.tokens) +
      " · " +
      r.toolCalls +
      " Werkzeugaufrufe";
    await load();
  } catch (e) {
    $("response").textContent = e.message;
    $("runState").textContent = "Kein Ergebnis erzeugt.";
  } finally {
    request = null;
    $("stop").hidden = true;
    $("send").disabled = !agent || !state.models.length;
  }
};
$("clear").onclick = () =>
  act(async () => {
    await api("/api/history/clear", {});
    $("response").textContent = "Eigener Gesprächskontext gelöscht.";
  });
$("invite").onclick = () =>
  act(async () => {
    const r = await api("/api/users", {
      entraId: $("entraId").value,
      email: $("email").value,
      name: $("personName").value,
      trial: $("trial").checked,
      role: $("personRole").value,
      agents: selected($("newGrants")),
    });
    $("tokenOut").textContent = r.token
      ? ($("trial").checked ? "48h-Testschlüssel: " : "Einmalcode: ") + r.token
      : "Versandstatus: " + r.delivery;
    await load();
  });
$("importDocs").onclick = () =>
  act(async () => {
    const roles = selected($("docRoles")),
      userIds = selected($("docUsers"));
    for (const f of $("docfile").files) {
      if (f.size > 100000) throw Error("Datei zu groß: " + f.name);
      await api("/api/docs", {
        title: f.name,
        source: "obsidian:" + f.name,
        content: await f.text(),
        roles,
        userIds,
        agents: selected($("docAgents")),
      });
    }
    await load();
  });
$("key").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("signin").click();
});
api("/api/state")
  .then(() => {
    if (!$("key").value) $("signin").click();
  })
  .catch(() => {});
setInterval(async () => {
  if (
    !document.hidden &&
    state &&
    (request ||
      state.jobs.some((j) =>
        ["running", "retry_at", "queued"].includes(j.state),
      ))
  )
    try {
      const fresh = await api("/api/state");
      state.jobs = fresh.jobs;
      state.steps = fresh.steps;
      state.citations = fresh.citations;
      state.artifacts = fresh.artifacts;
      renderCockpit({ state, agent, api, act, load });
    } catch {
      location.reload();
    }
}, 5000);

api("/health").then(({ sso }) => {
  $("activation").hidden = sso;
  $("oidc").hidden = !sso;
});
