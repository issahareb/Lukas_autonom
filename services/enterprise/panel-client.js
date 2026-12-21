// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An application can offer case details only. The approval window and this
// frame talk over a private port. No result or credential is sent to the host.
import { checkedRecord, fields } from "./panel-record.mjs";
import { label } from "./panel-text.mjs";

const $ = id => document.getElementById(id);
const origins = new Set(document.documentElement.dataset.origins.split(" "));
const accessKey = document.documentElement.dataset.login === "key";
const embedded = location.pathname === "/panel";
const text = key => label(lang, key);
const main = $("actions");
const link = $("language");
let lang = /^de\b/i.test(navigator.language) ? "de" : "en";
let current, port, popup, pending, result, requestId, timer, expiry;
let employee, question = "", agent, model, key = "";
let mode = "inactive", message = "failed";

function element(parent, tag, content, id) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (id) node.id = id;
  parent.append(node);
  return node;
}

function button(parent, id, action) {
  const control = element(parent, "button", text(id), id);
  control.type = "button";
  control.onclick = action;
  return control;
}

function select(role, choices, selected, title) {
  const group = element(main, "label", text(role));
  const field = element(group, "select", undefined, role);
  for (const choice of choices) field.add(new Option(title(choice), choice));
  field.value = selected;
  return field;
}

function show(next, status) {
  mode = next;
  message = status;
  render();
}

function clearSensitive() {
  key = "";
  employee = null;
  pending = null;
  result = null;
  agent = model = null;
  question = "";
  clearTimeout(timer);
  clearTimeout(expiry);
}

function invalidate(status) {
  clearSensitive();
  if (port) {
    port.postMessage({ type: "cancel" });
    port.close();
    port = null;
  }
  popup = null;
  current = null;
  show("inactive", status);
}

function disconnect() {
  const snapshot = current;
  invalidate("expired");
  current = snapshot;
  show("case");
}

function render() {
  const t = text;
  document.documentElement.lang = lang;
  link.textContent = lang === "en" ? "DE" : "EN";
  link.lang = lang === "en" ? "de" : "en";
  link.setAttribute("aria-label", lang === "en" ? "Deutsch" : "English");
  link.disabled = ["checking", "sending", "sharing"].includes(mode);
  $("title").textContent = t(embedded ? "case" : ["login", "checking"].includes(mode) ? "signIn" : "review");
  $("status").textContent = message ? t(message) : "";
  $("case").hidden = !current;
  $("source").textContent = $("ref").textContent = $("stage").textContent = "";
  $("fields").replaceChildren();
  main.replaceChildren();
  $("return").replaceChildren();
  $("privacy").textContent = embedded && current && !result ? t("panelPrivacy") : "";
  $("answer").hidden = !result;
  $("heading").textContent = t("response");
  $("response").textContent = result?.answer ?? "";
  $("modelName").textContent = result?.model ?? "";
  if (!current) return;
  const { host, record } = current;
  $("source").textContent = t("source") + " " + host;
  $("ref").textContent = record.ref;
  $("stage").textContent = t(record.stage);
  for (const field of ["kind", "items", "due"]) {
    if (!Object.hasOwn(record, field)) continue;
    element($("fields"), "dt", t(field));
    const display = field === "kind" ? t(record.kind) :
      field === "due" ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeZone: "UTC" })
        .format(new Date(record.due)) : record[field];
    element($("fields"), "dd", display);
  }
  if (embedded) {
    if (result) {
      button($("return"), "hide", disconnect);
    } else if (mode === "case") {
      button(main, "handoff", launch);
    } else if (mode === "waiting") {
      button(main, "discard", disconnect).className = "secondary";
    }
    return;
  }
  if (mode === "login") {
    if (accessKey) {
      const field = element(element(main, "label", t("key")), "input", undefined, "token");
      field.type = "password";
      field.autocomplete = "off";
      field.spellcheck = false;
      field.maxLength = 160;
      field.onkeydown = e => { if (e.key === "Enter") checkAccess(); };
    } else {
      const signIn = element(main, "a", t("signInLink"));
      signIn.href = "/";
      signIn.target = "_blank";
      signIn.rel = "noopener noreferrer";
    }
    button(main, "connect", checkAccess);
  }
  if (mode === "edit") edit();
  if (result && mode === "answer") {
    $("privacy").textContent = t("shareHint");
    button($("return"), "share", share);
  }
  if (mode !== "sending" && mode !== "checking") {
    const exit = button(result ? $("return") : main, "exit", () => {
      invalidate("failed");
      window.close();
    });
    exit.className = "secondary";
  }
}

function edit() {
  element(main, "p", text("account") + " " + employee.employee.name, "account");
  const who = select("agent", employee.agents, agent, text);
  const which = select("model", employee.models, model,
    id => id.startsWith("own:") ? text("own") + " · " + id.slice(4) : id);
  const input = element(element(main, "label", text("question")), "textarea", undefined, "question");
  input.maxLength = 1200;
  input.rows = 3;
  input.value = question;
  input.placeholder = text("placeholder");
  element(main, "p", text("disclosure"), "cost");
  const group = element(main, "label", undefined, "notice");
  const agree = element(group, "input", undefined, "confirm");
  agree.type = "checkbox";
  element(group, "span", text("acknowledge"));
  const send = button(main, "ask", submit);
  send.disabled = true;
  function changed() {
    question = input.value;
    agent = who.value;
    model = which.value;
    if (agree.checked) $("status").textContent = text("editing");
    agree.checked = false;
    send.disabled = true;
  }
  who.onchange = which.onchange = input.oninput = changed;
  agree.onchange = () => {
    if (agree.checked) $("status").textContent = "";
    send.disabled = !(agree.checked && input.value.trim() && input.value === question &&
      who.value === agent && which.value === model);
  };
}

async function api(path, body) {
  const response = await fetch("/api/panel/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "x-lukas-request": "1", "content-type": "application/json",
      ...(key ? { authorization: "Bearer " + key } : {}),
    },
    cache: "no-store", credentials: accessKey ? "omit" : "same-origin", redirect: "error",
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(body ? 80000 : 15000),
  });
  if (!response.ok) throw response.status;
  return response.json();
}

async function checkAccess() {
  if (mode !== "login" || !port) return;
  if (accessKey) {
    key = $("token").value.trim();
    $("token").value = "";
    if (!/^[\w-]{32,160}$/.test(key)) {
      key = "";
      return show("login", "signInError");
    }
  }
  show("checking", "checking");
  try {
    const details = await api("access");
    if (mode !== "checking") return;
    if (!details.agents.length || !details.models.length) {
      key = "";
      return show("login", "denied");
    }
    employee = details;
    [agent] = employee.agents;
    [model] = employee.models;
    show("edit");
    $("question").focus();
  } catch {
    key = "";
    if (mode === "checking") show("login", "signInError");
  }
}

async function submit() {
  if (mode !== "edit" || !port || !current || !$("confirm").checked ||
      !$("question").value.trim() || $("question").value !== question ||
      $("agent").value !== agent || $("model").value !== model) return;
  const data = { ...current, requestId, agent, model, employee: employee.employee.id,
    language: lang, question, reviewed: true };
  show("sending", "running");
  try {
    const value = await api("run", data);
    if (mode !== "sending") return;
    if (typeof value.answer !== "string" || !value.answer.trim() || typeof value.model !== "string") throw Error();
    result = value;
    show("answer", "done");
    $("answer").focus();
  } catch (status) {
    if (mode === "sending") show("held", status === 409 ? "duplicate" : "unknown");
  } finally {
    key = "";
    employee = null;
    question = "";
  }
}

function share() {
  if (mode !== "answer" || !port || !result) return;
  port.postMessage({ type: "show", result, requestId });
  show("sharing", "sent");
  timer = setTimeout(() => {
    if (mode === "sharing") show("held", "unknown");
  }, 6000);
}

function launch() {
  if (mode !== "case" || !current) return;
  pending = current;
  popup = window.open("/panel/review", "_blank");
  if (!popup) {
    pending = null;
    return show("case", "blocked");
  }
  show("opening", "sent");
  timer = setTimeout(() => {
    if (mode === "opening") {
      popup = pending = null;
      show("case", "blocked");
    }
  }, 12000);
}

function receive(event) {
  if (event.source === parent && origins.has(event.origin) && event.origin !== location.origin) {
    if (event.data?.type !== "lukas.case.v1") return;
    if (event.data.record === null) return invalidate("empty");
    const record = checkedRecord(event.data.record);
    if (current && current.host === event.origin && record &&
        JSON.stringify(record) === JSON.stringify(current.record) &&
        fields(event.data, ["type", "record"])) return;
    invalidate("held");
    if (!record || !fields(event.data, ["type", "record"])) return;
    current = { host: event.origin, record };
    show("case");
    return;
  }
  if (mode !== "opening" || !pending || event.origin !== location.origin ||
      !popup || event.source !== popup || event.ports.length !== 1 ||
      event.data !== "lukas.review.v1") return;
  clearTimeout(timer);
  port = event.ports[0];
  popup = null;
  requestId = crypto.randomUUID();
  const active = port;
  active.onmessage = ({ data }) => {
    if (active !== port) return;
    if (data?.type === "cancel") {
      active.close();
      port = null;
      show(result ? "finished" : "case");
      return;
    }
    if (data?.type !== "show" || data.requestId !== requestId || mode !== "waiting" ||
        typeof data.result?.answer !== "string" || data.result.answer.length > 12000 ||
        typeof data.result.model !== "string") return;
    result = { answer: data.result.answer, model: data.result.model };
    show("finished", "done");
    clearTimeout(expiry);
    expiry = setTimeout(() => invalidate("timedOut"), 10 * 60 * 1000);
    active.postMessage({ type: "shown", requestId });
  };
  active.postMessage({ ...pending, lang, requestId });
  pending = null;
  show("waiting", "sent");
}

function startReview() {
  if (top !== self || !window.opener) return;
  try {
    const source = window.opener;
    if (source.location.origin !== location.origin || source.location.pathname !== "/panel" ||
        source.parent === source) return;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = ({ data }) => {
      if (!port) return;
      if (data?.type === "cancel") return invalidate("expired");
      if (data?.type === "shown" && mode === "sharing" && data.requestId === requestId) {
        clearTimeout(timer);
        show("finished", "delivered");
        return;
      }
      if (mode !== "opening" || !origins.has(data?.host) || !checkedRecord(data?.record)) return;
      clearTimeout(timer);
      current = { host: data.host, record: checkedRecord(data.record) };
      lang = data.lang === "de" ? "de" : "en";
      requestId = data.requestId;
      expiry = setTimeout(() => invalidate("timedOut"), 10 * 60 * 1000);
      show("login", accessKey ? "signInHint" : "ssoHint");
    };
    source.postMessage("lukas.review.v1", location.origin, [channel.port2]);
    window.opener = null;
    show("opening", "waitingForCase");
    timer = setTimeout(() => invalidate("failed"), 12000);
  } catch { invalidate("failed"); }
}

link.onclick = () => {
  lang = lang === "en" ? "de" : "en";
  render();
};
addEventListener("pagehide", () => invalidate("expired"));
render();
if (embedded && top !== self && parent === top) {
  addEventListener("message", receive);
  show("inactive", "empty");
} else if (!embedded) startReview();
