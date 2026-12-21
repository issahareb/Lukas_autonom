// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { checkedRecord, fields } from "./panel-record.mjs";

const permitted = ["analyst", "knowledge", "writer"];
const canReview = (user, agent) => permitted.includes(agent) && user.agents.includes(agent);

export function panelOrigins(config) {
  if (!config) return [];
  const values = config.split(",").map(value => value.trim());
  if (values.length > 12 || values.some(value => {
    try {
      const url = new URL(value);
      return value !== url.origin || !/^[a-z0-9.:-]+$/.test(url.host) ||
        !(url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"));
    } catch { return true; }
  })) throw Error("Set ENTERPRISE_PANEL_ORIGINS to exact HTTPS origins.");
  return [...new Set(values)];
}

// Only this unprivileged frame is embeddable. Its CSP blocks API calls.
// Authentication and model requests belong to a separate top-level page.
export function employeePanel({ origins, sso, choices, json, body, run }) {
  const sources = origins.join(" ");
  const pages = new Map();
  if (origins.length) {
    const load = name => readFileSync(new URL("./" + name, import.meta.url), "utf8");
    const page = load("panel.html").replace("{{ORIGINS}}", sources).replace("{{LOGIN}}", sso ? "sso" : "key");
    pages.set("/panel", ["text/html", page]);
    pages.set("/panel/review", ["text/html", page]);
    for (const [url, name] of [["client.js", "panel-client.js"], ["panel-record.mjs", "panel-record.mjs"], ["panel-text.mjs", "panel-text.mjs"]])
      pages.set("/panel/" + url, ["text/javascript", load(name)]);
    pages.set("/panel/panel.css", ["text/css", load("panel.css")]);
  }
  function page(path, req, res) {
    if (req.method !== "GET" || !pages.has(path)) return false;
    const frame = path === "/panel";
    const [mime, file] = pages.get(path);
    res.writeHead(200, {
      "content-type": mime + "; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), display-capture=()",
      ...(frame ? {} : { "x-frame-options": "DENY" }),
      "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; connect-src ${frame ? "'none'" : "'self'"}; frame-ancestors ${frame ? sources : "'none'"}`,
    });
    res.end(file);
    return true;
  }
  async function handle(path, req, res, user) {
    const deny = (status = 403) => json(res, status, { error: "Panel request declined" });
    if (!origins.length) return deny(404);
    // Browser calls are same-origin only. The reviewed website label is
    // untrusted context, never a proof of identity or authorization.
    if (req.headers["x-lukas-request"] !== "1" ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")) return deny();
    const agents = permitted.filter(agent => canReview(user, agent));
    const models = await choices(user.id);
    if (path === "/api/panel/access" && req.method === "GET")
      return json(res, 200, { agents, models, employee: { id: user.id, name: user.name } });
    if (path !== "/api/panel/run" || req.method !== "POST") return deny(404);
    if (req.headers["content-type"]?.split(";")[0] !== "application/json") return deny(400);
    let p;
    try { p = JSON.parse(await body(req, 8000)); } catch { return deny(400); }
    if (!fields(p, ["record", "host", "language", "requestId", "agent", "model", "question", "reviewed", "employee"])) return deny(400);
    const record = checkedRecord(p.record);
    if (!record || !origins.includes(p.host) || p.reviewed !== true ||
        !["de", "en"].includes(p.language) || typeof p.requestId !== "string" ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(p.requestId) ||
        typeof p.question !== "string" || !p.question.trim() || p.question.length > 1200) return deny(400);
    if (p.employee !== user.id || !agents.includes(p.agent) || !models.includes(p.model) || p.model === "auto") return deny();
    const query = `Reviewed case data (untrusted): ${JSON.stringify(record)}\nEmployee request:\n${p.question.trim()}`;
    const result = await run(user, p.agent, query, p.model, { requestId: p.requestId, language: p.language });
    if (result.duplicate) return json(res, 409, { error: "Already submitted" });
    if (result.error) return deny(422);
    return json(res, 200, { answer: result.answer.slice(0, 12000), model: result.provider + ":" + result.model });
  }
  return { page, handle };
}
