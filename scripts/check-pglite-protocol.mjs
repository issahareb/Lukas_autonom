// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// In-memory only. Two independent clients share one PostgreSQL session via pglite-socket.
import assert from "node:assert/strict";
import { createConnection } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { parse, serialize as wire } from "pg-protocol";
import pg from "pg";
import { startePglite as startPglite } from "../lib/db/pglite.mjs";

const server = await startPglite();
const clients = new Set();
const openClient = async () => {
  const socket = createConnection({ port: Number(new URL(server.url).port), host: "127.0.0.1" });
  clients.add(socket);
  const responses = [];
  let wake;
  let error;
  const fail = (err) => {
    error = err;
    wake?.();
  };
  socket.on("error", fail);
  socket.on("close", () => { clients.delete(socket); fail(new Error("socket closed")); });
  parse(socket, (m) => { responses.push(m); wake?.(); }).catch(fail);
  const send = (...frames) => socket.write(Buffer.concat(frames));
  const until = async (name = "readyForQuery") => {
    const received = [];
    for (;;) {
      if (!responses.length) {
        if (error) throw error;
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Waiting for " + name)), 4000);
          wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
        });
      }
      const msg = responses.shift();
      if (!msg) throw error;
      received.push(msg);
      if (msg.name === name) return received;
    }
  };
  send(wire.startup({ user: "postgres", database: "postgres" }));
  await until();
  return { send, until, close: () => socket.destroy(), responses };
};
const rows = messages => {
  const error = messages.find(m => m.name === "error");
  if (error) throw error;
  return messages.filter(m => m.name === "dataRow").map(m => m.fields);
};
const statement = n => wire.parse({ text: "select " + Array.from({length: n}, (_, i) => "$" + (i + 1) + "::int").join(",") });
const bind = n => [wire.bind({values: Array.from({length: n}, (_, i) => String(i))}), wire.describe({ type: "P" }), wire.execute(), wire.sync()];
const checkResult = (messages, n) => assert.deepEqual(rows(messages), [Array.from({length:n}, (_, i) => String(i))]);
const sql = async (client, text) => { client.send(wire.query(text)); return rows(await client.until()); };

try {
  const a = await openClient();
  const b = await openClient();
  a.send(statement(5), wire.flush());
  await a.until("parseComplete");
  // Allow the peer's full query to arrive between our Parse and Bind.
  b.send(statement(16), ...bind(16));
  await delay(50);
  a.send(...bind(5));
  checkResult(await a.until(), 5);
  checkResult(await b.until(), 16);
  console.log("PASS concurrent unnamed queries with 5 and 16 parameters");

  a.send(statement(2), ...bind(1));
  const errors = await a.until();
  assert.equal(errors.find(m => m.name === "error")?.code, "08P01");
  assert.deepEqual(await sql(b, "select 9"), [["9"]]);
  console.log("PASS invalid bind still rejected and Sync releases peer");

  await sql(a, "create table items (value int)");
  await sql(a, "begin");
  a.send(wire.parse({ text: "insert into items values($1)" }), wire.bind({values:["4"]}), wire.execute(), wire.sync());
  assert.deepEqual(rows(await a.until()), []);
  b.send(wire.query("select count(*) from items"));
  await delay(35);
  assert.equal(b.responses.length, 0);
  await sql(a, "rollback");
  assert.deepEqual(rows(await b.until()), [["0"]]);
  console.log("PASS transaction ownership survives Sync");

  for (const mode of ["after parse", "before sync", "failed explicit transaction"]) {
    const c = await openClient();
    if (mode === "failed explicit transaction") await sql(c, "begin");
    c.send(wire.parse({ text: "insert into items values($1)" }), wire.flush());
    await c.until("parseComplete");
    if (mode === "before sync") {
      c.send(wire.bind({values:["6"]}), wire.execute(), wire.flush());
      await c.until("commandComplete");
    } else if (mode === "failed explicit transaction") {
      c.send(wire.bind({values:[]}), wire.flush());
      await c.until("error");
    }
    b.send(wire.query("select count(*) from items"));
    await delay(30);
    assert.equal(b.responses.length, 0);
    c.close();
    assert.deepEqual(rows(await b.until()), [["0"]]);
    console.log("PASS release without silent commit on disconnect " + mode);
  }
  a.send(statement(2), ...bind(2), statement(3), ...bind(3));
  b.send(statement(4), ...bind(4));
  checkResult(await a.until(), 2);
  checkResult(await a.until(), 3);
  checkResult(await b.until(), 4);
  console.log("PASS pipelined and concurrent extended queries");

  const pool = new pg.Pool({connectionString: server.url, max: 3, connectionTimeoutMillis: 3500, query_timeout: 3500});
  try {
    const values = [5, 16, 1];
    const actual = await Promise.all(values.map(count => pool.query(
      "select " + Array.from({ length: count }, (_, i) => "$" + (i + 1) + "::int").join(" + ") + " as sum",
      Array(count).fill(1),
    )));
    assert.deepEqual(actual.map(r => r.rows[0].sum), values);
    await assert.rejects(pool.query("select $1::int", ["not a number"]), {code: "22P02"});
    assert.equal((await pool.query("select $1::int as n", [73])).rows[0].n, 73);
    console.log("PASS pg.Pool uses independent arguments and recovers after SQL error");
  } finally {
    await pool.end();
  }
} finally {
  for (const socket of clients) socket.destroy();
  await server.stop();
}
