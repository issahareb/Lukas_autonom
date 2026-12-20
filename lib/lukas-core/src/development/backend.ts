// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Trusted code shared verbatim by the guest and the optional offline starter.
// Only the three fixed web assets are served. No command, database path or SQL
// statement comes from the model. The SQLite database belongs to one test.
export const RECORDS = String.raw`async function startRecords(files, database) {
  const { createServer } = require("node:http");
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(database);
  db.exec(
    "PRAGMA trusted_schema = OFF; CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY, title TEXT NOT NULL, value TEXT NOT NULL) STRICT;",
  );
  const list = db.prepare("SELECT id, title, value FROM records ORDER BY id");
  const insert = db.prepare("INSERT INTO records(title, value) VALUES(?, ?) RETURNING *");
  const change = db.prepare("UPDATE records SET title=?, value=? WHERE id=? RETURNING *");
  const drop = db.prepare("DELETE FROM records WHERE id=?");
  const assets = new Map([
    ["/", ["text/html", files["index.html"]]],
    ["/style.css", ["text/css", files["style.css"]]],
    ["/app.js", ["text/javascript", files["app.js"]]],
  ]);
  let origin,
    reads = 0,
    writes = 0;
  const server = createServer({ requestTimeout: 5000, headersTimeout: 4000 }, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Referrer-Policy", "no-referrer");
    const reply = (code, data = {}) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    try {
      const site = req.headers["sec-fetch-site"];
      if (
        "http://" + req.headers.host !== origin ||
        (site && site !== "same-origin" && site !== "none") ||
        (req.headers.origin && req.headers.origin !== origin)
      )
        return reply(403);
      const asset = assets.get(req.url);
      if (req.method === "GET" && asset) {
        res.writeHead(200, { "Content-Type": asset[0] + "; charset=utf-8" });
        return res.end(asset[1]);
      }
      if (req.url === "/favicon.ico" && req.method === "GET") return reply(204);
      const target = /^\/api\/records(?:\/([1-9]\d{0,8}))?$/.exec(req.url);
      if (!target) return reply(404);
      const id = Number(target[1]);
      if (req.method === "GET" && !id) {
        reads++;
        return reply(200, list.all());
      }
      if (req.headers.origin !== origin) return reply(403);
      if (req.method === "DELETE" && id) {
        const deleted = drop.run(id).changes;
        if (deleted) writes++;
        return reply(deleted ? 200 : 404);
      }
      if (!((req.method === "POST" && !id) || (req.method === "PUT" && id))) return reply(405);
      if (req.headers["content-type"]?.split(";")[0] !== "application/json") return reply(415);
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return reply(413);
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (
        !data ||
        typeof data.title !== "string" ||
        !data.title.trim() ||
        data.title.length > 120 ||
        typeof data.value !== "string" ||
        data.value.length > 500 ||
        Object.keys(data).length !== 2
      )
        return reply(400);
      if (!id && list.all().length >= 100) return reply(409);
      const row = id ? change.get(data.title, data.value, id) : insert.get(data.title, data.value);
      if (row) writes++;
      return reply(row ? (id ? 200 : 201) : 404, row);
    } catch {
      reply(400);
    }
  });
  server.maxConnections = 12;
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  origin = "http://127.0.0.1:" + server.address().port;
  return {
    url: origin + "/",
    counters: () => ({ reads, writes, rows: list.all().length }),
    close() {
      server.close(() => db.close());
      server.closeAllConnections();
    },
  };
}`;

export const SERVER_FILE = `"use strict";
// Local prototype only. Keep this server on loopback and use synthetic data.
${RECORDS}
const { readFileSync } = require("node:fs");
const path = require("node:path");
const asset = name => readFileSync(path.join(__dirname, name), "utf8");
const files = { "index.html":asset("index.html"), "style.css":asset("style.css"), "app.js":asset("app.js") };
startRecords(files, path.join(__dirname, "prototype.sqlite")).then(server => {
  console.log("Local prototype " + server.url);
  process.on("SIGINT", () => server.close());
  process.on("SIGTERM", () => server.close());
});
`;

export const recordsPrompt = `A dedicated SQLite API is already running on the same origin. Use only its relative URLs via fetch.
GET /api/records returns an array of {id:number,title:string,value:string}. It starts empty.
POST /api/records creates a row. PUT /api/records/ID updates it. For both, send Content-Type application/json and JSON {title:string,value:string} only. Each returns the saved row. DELETE /api/records/ID removes a row.
Keep title under 120 characters and value under 500. Display data via textContent. Await writes before showing results.
Your steps MUST create at least one record and end with expect for visible text that also appears when the page loads again in a fresh browser session. Load existing records on page load. Avoid localStorage. Never request an absolute URL.`;
