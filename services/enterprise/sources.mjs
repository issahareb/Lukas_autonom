// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { lexicalRelevance, searchApproved } from "./dist/knowledge.mjs";
import { searchMcp, localMcp } from "./mcp.mjs";
// Read-only enterprise connectors. Credentials are supplied by the operator,
// never by the model, and no production Lukas tools or credentials are loaded.
import { guardConnectorData } from "../../lib/lukas-core/src/agent/outbound-data.mjs";
import { ImapFlow } from "imapflow";
import { beforeRequest } from "./connector-contract.mjs";
import { simpleParser } from "mailparser";

export const AGENTS = Object.freeze({
  mcp: {
    title: "MCP",
    tool: "search_mcp",
    description: "Freigegebene Werkzeuge durchsuchen",
    instruction:
      "Nutze für Anfragen zu externen Quellen die freigegebene MCP-Suche. Gib Quellen an.",
  },
  knowledge: {
    title: "Company Brain",
    tool: "search_knowledge",
    description:
      "Obsidian, Markdown, Skills und freigegebenes Unternehmenswissen",
    instruction:
      "Beantworte Fragen zum freigegebenen Wissen. Zitiere Dokumenttitel und Quellen-IDs.",
  },
  mail: {
    title: "E-Mail",
    tool: "search_mail",
    description: "Lesen und auswerten eines autorisierten Testpostfachs",
    instruction:
      "Suche im freigegebenen Postfach, fasse zusammen und verfasse bei Bedarf Entwürfe. Du kannst keine Mail verschicken.",
  },
  project: {
    title: "Projektmanagement",
    tool: "search_projects",
    description: "Freigegebene ClickUp- oder SharePoint-Listen",
    instruction:
      "Analysiere die tatsächlichen Aufgaben, Status und Fristen. Ändere nie direkt etwas. Eine neue Aufgabe kannst du nur vorschlagen (propose_clickup_task); angelegt wird sie erst, wenn die Person sie unter Freigaben bestätigt. Behaupte nie, etwas angelegt zu haben.",
  },
  meeting: {
    title: "Meeting Intelligence",
    tool: "search_meetings",
    description: "Freigegebene Fathom-Meetings",
    instruction:
      "Extrahiere Entscheidungen und Aufgaben aus autorisierten Meetings. Erfinde keine Besprechungen.",
  },
  analyst: {
    title: "Analyse & Strategie",
    tool: "search_knowledge",
    description: "Analysen auf Basis freigegebenen Wissens",
    instruction:
      "Analysiere, prüfe Annahmen und trenne Fakten von Empfehlungen.",
  },
  writer: {
    title: "Texter",
    tool: "search_knowledge",
    description: "Entwürfe mit freigegebenem Kontext",
    instruction: "Schreibe Entwürfe. Führe keine externen Aktionen aus.",
  },
});
export const AGENT_IDS = Object.keys(AGENTS);
export const allowed = (user, agent) =>
  !!user &&
  user.active === true &&
  Object.hasOwn(AGENTS, agent) &&
  Array.isArray(user.agents) &&
  user.agents.includes(agent);

const ids = (x) =>
  String(x || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
const text = (x, n = 1200) => String(x ?? "").slice(0, n);
export function graphConfigured(env, kind) {
  return !!(env.ENTERPRISE_GRAPH_CLIENT && env.ENTERPRISE_GRAPH_SECRET && env.ENTERPRISE_GRAPH_TENANT &&
    (kind === "mail" ? env.ENTERPRISE_GRAPH_MAILBOX : env.ENTERPRISE_GRAPH_SITE && env.ENTERPRISE_GRAPH_LIST));
}

// The owner can bind a single mailbox and a dedicated SharePoint list. No
// model-supplied path, filter, nextLink, header or identity goes to Graph.
async function graphSource(env, kind, query, authorize) {
  const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const tenant = env.ENTERPRISE_GRAPH_TENANT;
  const mail = kind === "mail";
  const mailbox = env.ENTERPRISE_GRAPH_MAILBOX;
  const site = env.ENTERPRISE_GRAPH_SITE;
  const list = env.ENTERPRISE_GRAPH_LIST;
  const [host, collection, web, ...extra] = (site || "").split(",");
  if (!guid.test(tenant) || !guid.test(env.ENTERPRISE_GRAPH_CLIENT) ||
      (mail ? !guid.test(mailbox) : (!guid.test(list) || !/^[a-z0-9-]+\.sharepoint\.com$/i.test(host)
          || !guid.test(collection) || !guid.test(web) || extra.length))) throw Error("Ungültige Microsoft-Konfiguration");
  const operation = mail ? "outlook" : "sharepoint";
  await beforeRequest(operation, authorize);
  const res = await fetch("https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/token", {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({client_id:env.ENTERPRISE_GRAPH_CLIENT,client_secret:env.ENTERPRISE_GRAPH_SECRET,
      grant_type:"client_credentials",scope:"https://graph.microsoft.com/.default"}),
  });
  if (!res.ok) throw Error("Microsoft-Anmeldung fehlgeschlagen");
  const token = (await res.json()).access_token;
  if (typeof token !== "string" || !token) throw Error("Microsoft-Anmeldung fehlgeschlagen");
  const path = mail ? "users/" + mailbox + "/mailFolders/inbox/messages?$top=50&$select=id,subject,receivedDateTime,bodyPreview&$orderby=receivedDateTime%20desc"
    : "sites/" + site + "/lists/" + list + "/items?$top=50&$expand=fields($select=Title,Status,DueDate)";
  await beforeRequest(operation, authorize);
  const data = await requestJson("https://graph.microsoft.com/v1.0/" + path, {Authorization:"Bearer " + token});
  await beforeRequest(operation, authorize);
  if (!Array.isArray(data.value)) throw Error("Microsoft-Antwort unvollständig");
  const records = data.value.slice(0,50).map(item => mail ?
    {id:"outlook:"+text(item.id,300),subject:text(item.subject,250),date:text(item.receivedDateTime,50),preview:text(item.bodyPreview,500)} :
    {id:"sharepoint:"+text(item.id,100),title:text(item.fields?.Title,250),status:text(item.fields?.Status,100),due:text(item.fields?.DueDate,50)});
  return {status:"connected",records:ranked(records,query),scope:mail ? "Outlook, letzte 50 Posteingänge, Vorschau" : "SharePoint, erste 50 Listeneinträge"};
}

export function connectionStatus(env = process.env) {
  return {
    knowledge: true,
    mail: graphConfigured(env, "mail") || !!(
      env.ENTERPRISE_IMAP_HOST &&
      env.ENTERPRISE_IMAP_USER &&
      env.ENTERPRISE_IMAP_PASSWORD
    ),
    project: graphConfigured(env, "project") || !!(
      env.ENTERPRISE_CLICKUP_TOKEN &&
      ids(env.ENTERPRISE_CLICKUP_LIST_IDS).length
    ),
    meeting: !!(
      env.ENTERPRISE_FATHOM_KEY && ids(env.ENTERPRISE_FATHOM_MEETING_IDS).length
    ),
  };
}
async function requestJson(url, headers) {
  const res = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw Error("Quelle nicht erreichbar (HTTP " + res.status + ")");
  const reader = res.body.getReader();
  let total = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 2_000_000) throw Error("Quellantwort zu groß");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function ranked(records, query, limit = 5) {
  const terms = String(query)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 2)
    .slice(0, 20);
  return records
    .map((r, i) => ({
      r,
      i,
      score: terms.reduce(
        (s, t) => s + (JSON.stringify(r).toLowerCase().includes(t) ? 1 : 0),
        0,
      ),
    }))
    .filter((x) => x.score > 0 || !terms.length)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.r);
}
async function searchMail(query, env, authorize) {
  guardConnectorData(query);
  await beforeRequest("inbox", authorize);
  if (!connectionStatus(env).mail)
    return { status: "not_connected", records: [] };
  const client = new ImapFlow({
    host: env.ENTERPRISE_IMAP_HOST,
    port: 993,
    secure: true,
    auth: {
      user: env.ENTERPRISE_IMAP_USER,
      pass: env.ENTERPRISE_IMAP_PASSWORD,
    },
    logger: false,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
  let connected = false,
    lock;
  client.on("error", () => client.close());
  try {
    await client.connect();
    connected = true;
    await beforeRequest("inbox", authorize);
    lock = await client.getMailboxLock("INBOX", { readOnly: true });
    await beforeRequest("inbox", authorize);
    const count = client.mailbox?.exists ?? 0;
    if (!count) return { status: "connected", records: [] };
    const matches = await client.search(
      { or: [{ subject: query.slice(0, 150) }, { body: query.slice(0, 150) }] },
      { uid: true },
    );
    const selected = (Array.isArray(matches) ? matches : [])
      .slice(-8)
      .reverse();
    const out = [];
    for (const uid of selected) {
      // Envelope and a bounded preview only; no attachment or write action.
      await beforeRequest("inbox", authorize);
      const msg = await client.fetchOne(
        uid,
        { envelope: true, source: { start: 0, maxLength: 16000 } },
        { uid: true },
      );
      if (!msg) continue;
      let body = "";
      if (msg.source) {
        const parsed = await simpleParser(msg.source, {
          skipHtmlToText: false,
          skipTextToHtml: true,
        });
        body = text(parsed.text, 2000);
      }
      out.push({
        id: "mail:" + uid,
        subject: text(msg.envelope?.subject, 200),
        from: text(msg.envelope?.from?.map((a) => a.address).join(", "), 200),
        date: msg.envelope?.date,
        body,
      });
    }
    await beforeRequest("inbox", authorize);
    return { status: "connected", records: out };
  } finally {
    lock?.release();
    if (connected) await client.logout().catch(() => {});
    else client.close();
  }
}
async function searchProjects(query, env, authorize) {
  if (!connectionStatus(env).project)
    return { status: "not_connected", records: [] };
  const out = [];
  for (const id of ids(env.ENTERPRISE_CLICKUP_LIST_IDS).slice(0, 5)) {
    if (!/^[0-9]+$/.test(id))
      throw Error("Ungültige konfigurierte ClickUp-Liste");
    await beforeRequest("tasks", authorize);
    const data = await requestJson(
      "https://api.clickup.com/api/v2/list/" +
        id +
        "/task?include_closed=true&page=0",
      { Authorization: env.ENTERPRISE_CLICKUP_TOKEN },
    );
    await beforeRequest("tasks", authorize);
    for (const t of (data.tasks ?? []).slice(0, 100))
      out.push({
        id: "clickup:" + text(t.id, 100),
        title: text(t.name, 250),
        status: text(t.status?.status, 100),
        due: t.due_date ? new Date(Number(t.due_date)).toISOString() : null,
        description: text(t.description, 1500),
        url: text(t.url, 300),
      });
  }
  return {
    status: "connected",
    records: ranked(out, query),
    scope: "Konfigurierte Listen, jeweils erste Seite",
  };
}
async function searchMeetings(query, env, authorize) {
  if (!connectionStatus(env).meeting)
    return { status: "not_connected", records: [] };
  const permitted = ids(env.ENTERPRISE_FATHOM_MEETING_IDS);
  const out = [];
  await beforeRequest("recordings", authorize);
  const data = await requestJson(
    "https://api.fathom.ai/external/v1/meetings?include_summary=true&include_action_items=true",
    { "X-Api-Key": env.ENTERPRISE_FATHOM_KEY },
  );
  await beforeRequest("recordings", authorize);
  for (const m of data.items ?? []) {
    if (!permitted.includes(String(m.recording_id))) continue;
    out.push({
      id: "fathom:" + m.recording_id,
      title: text(m.title ?? m.meeting_title, 250),
      date: m.created_at,
      summary: text(m.default_summary?.markdown_formatted ?? m.summary, 2200),
      actions: (m.action_items ?? [])
        .slice(0, 8)
        .map((x) => text(x.description ?? x, 250)),
    });
  }
  return {
    status: "connected",
    records: ranked(out, query),
    scope: "Freigegebene Recording-IDs auf der ersten Ergebnisseite",
  };
}
// A single read snapshot avoids skipped rows during uploads. The caller
// checks the policy version again before returning any material to the model.
async function searchDocuments(pool, user, query) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query(
      `DECLARE authorised_chunks NO SCROLL CURSOR FOR
       SELECT d.id,d.title,d.source,c.body FROM enterprise_docs d
       JOIN enterprise_chunks c ON c.doc_id=d.id
       WHERE $1=ANY(d.roles) OR $1='owner' OR $2=ANY(d.user_ids)
       ORDER BY c.id DESC`,
      [user.role, user.id],
    );
    const deadline = performance.now() + 10000;
    let best = [];
    for (;;) {
      if (performance.now() > deadline) throw Error("Zeitlimit der Wissenssuche erreicht");
      const { rows } = await client.query("FETCH FORWARD 256 FROM authorised_chunks");
      // Stable ranking preserves newest-first ties across pages.
      best = await searchApproved(
        async () => best.concat(rows),
        r => {
          const relevance = lexicalRelevance(query, [r.title, r.source, r.body].join(" "));
          // A title matches every chunk. Prefer supporting passages while
          // preserving the combined relevance filter for unknown facts.
          return relevance && relevance + 0.1 * lexicalRelevance(query, r.body);
        },
        5,
      );
      if (rows.length < 256) break;
    }
    await client.query("COMMIT");
    return best;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}

export async function executeSource({
  pool,
  user,
  agent,
  tool,
  query,
  config = {},
  authorize,
}) {
  if (!allowed(user, agent) || AGENTS[agent].tool !== tool)
    throw Error("Zugriff verweigert");
  if (typeof query !== "string" || !query.trim() || query.length > 500)
    throw Error("Ungültige Suchanfrage");
  switch (tool) {
    case "search_mcp": {
      if (config.name) return searchMcp(config, query, authorize);
      await beforeRequest("localMcp", authorize);
      if (!allowed(user, "knowledge")) throw Error("Keine Wissensfreigabe");
      return localMcp(
        (term) =>
          executeSource({
            pool,
            user,
            agent: "knowledge",
            tool: "search_knowledge",
            query: term,
            authorize,
          }),
        query,
      );
    }
    case "search_knowledge": {
      // Authorisation BEFORE retrieval; no unfiltered document content in model prompts.
      await beforeRequest("documents", authorize);
      const records = await searchDocuments(pool, user, query);
      await beforeRequest("documents", authorize);
      return { status: "connected", records: records.map(r => ({ ...r, id: "doc:" + r.id })) };
    }
    case "search_mail":
      if (graphConfigured(config, "mail")) {
        if (user.id !== "owner" || user.role !== "owner") throw Error("Zugriff verweigert");
        return graphSource(config, "mail", query, authorize);
      }
      return searchMail(query, config, authorize);
    case "search_projects":
      if (graphConfigured(config, "project")) {
        if (user.id !== "owner" || user.role !== "owner") throw Error("Zugriff verweigert");
        return graphSource(config, "project", query, authorize);
      }
      return searchProjects(query, config, authorize);
    case "search_meetings":
      return searchMeetings(query, config, authorize);
    default:
      throw Error("Zugriff verweigert");
  }
}

export async function probeSource(kind, config, authorize) {
  if (kind === "project") await searchProjects("", config, authorize);
  else if (kind === "meeting") {
    const r = await searchMeetings("", config, authorize);
    if (!r.records.length) throw Error("No permitted meeting found");
  } else throw Error("Unknown source");
}
