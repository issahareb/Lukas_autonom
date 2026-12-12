// Read-only enterprise connectors. Credentials are supplied by the operator,
// never by the model. The registry imports only role prompts, never private tool grants.
import { specialists } from "./dist/enterprise-runtime.mjs";
import { createHash, randomUUID } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

export const AGENTS = Object.freeze({
  ...Object.fromEntries(
    Object.entries(specialists).map(([id, a]) => [
      id,
      {
        ...a,
        tool: "search_knowledge",
        description: "Freigegebene Dokumente durchsuchen",
      },
    ]),
  ),
  orchestrator: {
    title: "Orchestrator",
    tool: "delegate",
    description: "Teilauftrag an einen freigegebenen Spezialisten delegieren",
    instruction:
      "Delegiere an geeignete Agenten und fasse ihre Ergebnisse mit Quellen zusammen.",
  },
  computer: {
    title: "Computer",
    tool: "read_page",
    description:
      "Freigegebene öffentliche HTTPS-Adresse im Browser öffnen. query ist die vollständige URL.",
    instruction:
      "Lies die gewünschte öffentliche Seite mit read_page. Keine externen Änderungen.",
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
    description: "Freigegebene ClickUp-Listen",
    instruction:
      "Analysiere die tatsächlichen Aufgaben, Status und Fristen. Ändere keine Projekte.",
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
const env = process.env;
const ids = (x) =>
  String(x || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
const text = (x, n = 1200) => String(x ?? "").slice(0, n);
export function connectionStatus() {
  return {
    knowledge: true,
    computer: !!(
      env.ENTERPRISE_BROWSER_URL &&
      env.ENTERPRISE_BROWSER_TOKEN &&
      env.ENTERPRISE_BROWSER_HOSTS
    ),
    mail: !!(
      env.ENTERPRISE_IMAP_HOST &&
      env.ENTERPRISE_IMAP_USER &&
      env.ENTERPRISE_IMAP_PASSWORD
    ),
    project: !!(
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
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.r);
}
async function withInbox(fn) {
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
  client.on("error", () => client.close());
  let connected = false,
    lock;
  try {
    await client.connect();
    connected = true;
    lock = await client.getMailboxLock("INBOX", { readOnly: true });
    return await fn(client);
  } finally {
    lock?.release();
    if (connected) await client.logout().catch(() => {});
    else client.close();
  }
}
async function searchMail(query) {
  if (!connectionStatus().mail) return { status: "not_connected", records: [] };
  return withInbox(async (client) => {
    const count = client.mailbox?.exists ?? 0;
    if (!count) return { status: "connected", records: [] };
    const uidQuery = /^mail:(\d+):(\d+)$/.exec(query);
    if (uidQuery && uidQuery[1] !== String(client.mailbox.uidValidity))
      throw Error("Mailbox changed");
    const matches = uidQuery
      ? [uidQuery[2]]
      : await client.search(
          {
            or: [
              { subject: query.slice(0, 150) },
              { body: query.slice(0, 150) },
            ],
          },
          { uid: true },
        );
    const selected = (Array.isArray(matches) ? matches : [])
      .slice(-8)
      .reverse();
    const out = [];
    for (const uid of selected) {
      // Envelope and a bounded preview only; no attachment or write action.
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
        id: "mail:" + client.mailbox.uidValidity + ":" + uid,
        subject: text(msg.envelope?.subject, 200),
        from: text(msg.envelope?.from?.map((a) => a.address).join(", "), 200),
        date: msg.envelope?.date,
        body,
      });
    }
    return { status: "connected", records: out };
  });
}

// UIDNEXT is the first unseen UID, not the current message count. Establish
// a high-water mark without replaying the inbox on first connection/reset.
export async function pollMailbox({ workspace, transaction }) {
  const principal = env.ENTERPRISE_MAIL_WATCH_USER;
  if (!principal || !connectionStatus().mail || !(await workspace())) return;
  const mailbox = createHash("sha256")
    .update(
      JSON.stringify([
        env.ENTERPRISE_IMAP_HOST,
        env.ENTERPRISE_IMAP_USER,
        principal,
      ]),
    )
    .digest("hex");
  await withInbox((client) =>
    transaction(async (c) => {
      if (
        !(await c.query("SELECT pg_try_advisory_xact_lock(7162050) AS ok"))
          .rows[0].ok
      )
        return;
      const {
        rows: [user],
      } = await c.query(
        "SELECT * FROM enterprise_users WHERE id=$1 AND active AND expires_at>now()",
        [principal],
      );
      if (!allowed(user, "mail")) return;
      const validity = String(client.mailbox.uidValidity),
        next = Number(client.mailbox.uidNext);
      if (!Number.isSafeInteger(next) || next < 1 || !/^\d+$/.test(validity))
        throw Error("Missing UID");
      const {
        rows: [row],
      } = await c.query(
        "SELECT * FROM enterprise_mail_cursor WHERE mailbox=$1",
        [mailbox],
      );
      let cursor = next;
      if (row?.validity === validity) {
        const start = Number(row.next_uid);
        if (next <= start) return;
        cursor = Math.min(start + 20, next);
        const uids = await client.search(
          { uid: start + ":" + (cursor - 1) },
          { uid: true },
        );
        if (!Array.isArray(uids)) throw Error("Search failed");
        const {
          rows: [{ version }],
        } = await c.query(
          "SELECT version FROM enterprise_policy WHERE id=1 FOR SHARE",
        );
        for (const uid of uids) {
          if (uid < start || uid >= cursor) throw Error("Unexpected UID");
          const key = "mail:" + validity + ":" + uid;
          const query =
            "Rufe search_mail mit dem exakten Schlüssel " +
            key +
            " auf. Prüfe Relevanz, extrahiere Aufgaben und Fristen und formuliere bei Bedarf einen Antwortentwurf. Kein Versand.";
          await c.query(
            `INSERT INTO enterprise_jobs(id,user_id,agent,query,channel,version,model,due,priority,state,event_key)
      VALUES($1,$2,'mail',$3,'mail',$4,'auto',now(),0,'queued',$5) ON CONFLICT(event_key) DO NOTHING`,
            [randomUUID(), user.id, query, version, mailbox + key],
          );
        }
      }
      await c.query(
        `INSERT INTO enterprise_mail_cursor VALUES($1,$2,$3,now()) ON CONFLICT(mailbox)
    DO UPDATE SET validity=excluded.validity,next_uid=excluded.next_uid,checked_at=now()`,
        [mailbox, validity, cursor],
      );
    }),
  );
}
async function searchProjects(query) {
  if (!connectionStatus().project)
    return { status: "not_connected", records: [] };
  const out = [];
  for (const id of ids(env.ENTERPRISE_CLICKUP_LIST_IDS).slice(0, 5)) {
    if (!/^[0-9]+$/.test(id))
      throw Error("Ungültige konfigurierte ClickUp-Liste");
    for (let page = 0; page < 10; page++) {
      const data = await requestJson(
        "https://api.clickup.com/api/v2/list/" +
          id +
          "/task?include_closed=true&page=" +
          page,
        { Authorization: env.ENTERPRISE_CLICKUP_TOKEN },
      );
      for (const t of (data.tasks ?? []).slice(0, 100))
        out.push({
          id: "clickup:" + text(t.id, 100),
          title: text(t.name, 250),
          status: text(t.status?.status, 100),
          due: t.due_date ? new Date(Number(t.due_date)).toISOString() : null,
          description: text(t.description, 1500),
          url: text(t.url, 300),
        });
      if (data.last_page || !data.tasks?.length) break;
    }
  }
  return {
    status: "connected",
    records: ranked(out, query),
    scope: "Konfigurierte Listen, bis zu zehn Seiten je Liste",
  };
}
async function searchMeetings(query) {
  if (!connectionStatus().meeting)
    return { status: "not_connected", records: [] };
  const permitted = ids(env.ENTERPRISE_FATHOM_MEETING_IDS);
  const out = [];
  let cursor = "";
  for (let page = 0; page < 10; page++) {
    const data = await requestJson(
      "https://api.fathom.ai/external/v1/meetings?include_summary=true&include_action_items=true&include_transcript=true" +
        (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      { "X-Api-Key": env.ENTERPRISE_FATHOM_KEY },
    );
    for (const m of data.items ?? []) {
      if (!permitted.includes(String(m.recording_id))) continue;
      out.push({
        id: "fathom:" + m.recording_id,
        title: text(m.title ?? m.meeting_title, 250),
        date: m.created_at,
        summary: text(m.default_summary?.markdown_formatted ?? m.summary, 2200),
        transcript: text(m.transcript?.map((t) => t.text).join(" "), 4000),
        actions: (m.action_items ?? [])
          .slice(0, 8)
          .map((x) => text(x.description ?? x, 250)),
      });
    }
    if (!data.next_cursor || data.next_cursor === cursor) break;
    cursor = data.next_cursor;
  }
  return {
    status: "connected",
    records: ranked(out, query),
    scope: "Freigegebene Recording-IDs auf maximal zehn Seiten",
  };
}
// Full-text search locates chunks. Re-rank by distinct term coverage on a
// single line, preserving surrounding prose or the header of a Markdown table.
export function passages(rows, terms) {
  const best = [];
  for (const row of rows) {
    const lines = row.body.split("\n");
    let score = 0,
      index = -1;
    for (const [i, line] of lines.entries()) {
      const words = new Set(line.toLowerCase().match(/[\p{L}\p{N}]+/gu));
      const hits = terms.filter((t) => words.has(t)).length;
      if (hits > score) {
        score = hits;
        index = i;
      }
    }
    if (index < 0) continue;
    const line = lines[index];
    let body;
    if (/^\s*\|/.test(line)) {
      let start = index;
      while (start > 0 && /^\s*\|/.test(lines[start - 1])) start--;
      body = lines
        .slice(start, Math.min(index, start + 2))
        .concat(line)
        .join("\n");
    } else {
      const pos = lines.slice(0, index).reduce((n, l) => n + l.length + 1, 0);
      body = row.body.slice(Math.max(0, pos - 180), pos + 500);
    }
    best.push({
      score,
      record: { ...row, id: "doc:" + row.id, body: body.slice(0, 800) },
    });
  }
  best.sort((a, b) => b.score - a.score);
  const seen = new Set();
  return best
    .filter(({ score, record }) => {
      if (score < best[0].score / 2 || seen.has(record.body)) return false;
      seen.add(record.body);
      return true;
    })
    .slice(0, 3)
    .map((item) => item.record);
}
export async function executeSource({
  pool,
  user,
  agent,
  tool,
  query,
  tenant,
  runId,
  version,
}) {
  if (!allowed(user, agent) || AGENTS[agent].tool !== tool)
    throw Error("Zugriff verweigert");
  if (typeof query !== "string" || !query.trim() || query.length > 500)
    throw Error("Ungültige Suchanfrage");
  switch (tool) {
    case "search_knowledge": {
      // Authorisation BEFORE retrieval; no unfiltered document content in model prompts.
      const terms = [
        ...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)),
      ].slice(0, 20);
      if (!terms.length) return { status: "connected", records: [] };
      const { rows } = await pool.query(
        `SELECT d.id,d.title,d.source,d.version,c.body FROM enterprise_docs d
        JOIN enterprise_chunks c ON c.doc_id=d.id, to_tsquery('simple',$3) term
        WHERE ($1=ANY(d.roles) OR $2=ANY(d.user_ids)) AND to_tsvector('simple',c.body) @@ term
        ORDER BY ts_rank_cd(to_tsvector('simple',c.body),term) DESC,c.id LIMIT 20`,
        [user.role, user.id, terms.join(" | ")],
      );
      return {
        status: "connected",
        records: passages(rows, terms),
      };
    }
    case "read_page": {
      if (!connectionStatus().computer)
        return { status: "not_connected", records: [] };
      const url = new URL(query);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        !ids(env.ENTERPRISE_BROWSER_HOSTS).includes(url.hostname)
      )
        throw Error("Destination denied");
      const sitzung = createHash("sha256")
        .update(JSON.stringify([tenant, user.id, version]))
        .digest("hex");
      const r = await requestBrowser({
        sitzung,
        schritte: [{ art: "oeffne", url: url.href }],
      });
      if (!r.ok || !r.bild) throw Error("Browser failed");
      const id = randomUUID();
      await pool.query(
        "INSERT INTO enterprise_artifacts VALUES($1,$2,$3,$4,'image/jpeg',$5)",
        [id, user.id, runId, version, r.bild],
      );
      return {
        status: "connected",
        records: [
          { id, url: r.url, title: r.titel, text: r.text?.slice(0, 6000) },
        ],
      };
    }
    case "search_mail":
      return searchMail(query);
    case "search_projects":
      return searchProjects(query);
    case "search_meetings":
      return searchMeetings(query);
    default:
      throw Error("Zugriff verweigert");
  }
}

async function requestBrowser(payload) {
  const res = await fetch(new URL("/operate", env.ENTERPRISE_BROWSER_URL), {
    method: "POST",
    headers: {
      authorization: "Bearer " + env.ENTERPRISE_BROWSER_TOKEN,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw Error("Browser RPC");
  return res.json();
}
