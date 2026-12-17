// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileBroker, workspaceTools } from "./workspace";

const available = (prompt: string) => workspaceTools(prompt)
  .flatMap(tool => tool.type === "function" ? [tool.function.name] : []);
const base = ["list_dir", "read_file", "write_file"];
assert.deepEqual(available("Create a calendar.ics"), [...base, "write_calendar"]);
assert.deepEqual(available("Save report.CSV"), [...base, "write_data"]);
assert.deepEqual(available("Kopiere x.txt"), [...base, "copy_file"]);
assert.deepEqual(available("Copy a.jsonl"), [...base, "write_data", "copy_file"]);
assert.deepEqual(available("copyright.jsonx"), base);
assert.deepEqual(available("write config.json"), base);

const root = await mkdtemp(join(tmpdir(), "paw-files-"));
try {
  const { execute, files } = fileBroker(root);
  assert.equal(JSON.parse(await execute("list_dir", {path: "."})).total, 0);
  await writeFile(join(root, "fixture.txt"), "Prüfung");
  assert.equal(await execute("read_file", { path: "fixture.txt" }), "Prüfung");
  const path = "output/nested/a.txt";
  await Promise.all(["a", "b"].map(content => execute("write_file", { path, content })));
  assert.equal(await readFile(join(root, path), "utf8"), "b");
  assert.equal(await execute("read_file", { path }), "b");
  assert.deepEqual(JSON.parse(await execute("list_dir", { path: "." })).entries, ["fixture.txt", "output"]);
  await symlink(root, join(root, "link"));
  await symlink("fixture.txt", join(root, "alias"));
  assert.match(await execute("read_file", { path: "alias" }), /^Error/);
  for (const bad of ["/tmp/test", "../test", "link/fixture.txt", "a/../b", "x\\y", ""]) {
    assert.match(await execute("write_file", { path: bad, content: "x" }), /^Error/);
  }
  assert.match(await execute("write_file", { path, content: "ä".repeat(40000) }), /^Error/);
  assert.equal(await readFile(join(root, "fixture.txt"), "utf8"), "Prüfung");
  assert.deepEqual([...files], [path]);
  const output = "output/data.json";
  await execute("write_file", { path: output, content: '{"value":1}' });
  assert.match(await execute("write_file", { path: output, content: '{"value":' }), /^Error: .*JSON/);
  assert.match(await execute("write_file", { content: '{"value":', path: output }), /^Error: identical invalid/);
  assert.equal(await execute("read_file", { path: output }), '{"value":1}');
  assert.match(await execute("write_file", { path: output, content: '{"value":2}' }), /^File saved/);
  assert.equal(await execute("read_file", { path: output }), '{"value":2}');
  for (const [file, content] of [
    ["blank-line.jsonl", '1\n\n'],
    ["blank-tail.ndjson", '1\n  '],
    ["duplicate.json", '{"a":1,"\\u0061":2}'],
    ["overflow.jsonl", '{"cost":1e9999}'],
    ["data.jsonl", '1\nfalse\n['],
    ["report.XML", "<report><item></report>"],
    ["figure.svg", "<document/>"],
    ["data.csv", "a,b\n1,2,3"],
    ["data.tsv", "a\tb\n1"],
    ["empty.ics", "BEGIN:VCALENDAR\r\nEND:VCALENDAR"],
    ["calendar", "BEGIN:VCALENDAR\nEND:VCALENDAR"],
  ] as const) {
    const reply = await execute("write_file", { path: file, content });
    assert.match(reply, /^Error:/);
    assert.ok(!files.has(file));
    await assert.rejects(readFile(join(root, file)), { code: "ENOENT" });
  }
  for (const [file, content] of [
    ["stream.ndjson", '1\n{"a":2}\n'],
    ["report.xml", '<root>ä &amp; é</root>'],
    ["image.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ["table.csv", 'k,v\n1,"a,b"'],
    ["data.tsv", 'k\tv\n1\t2'],
    ["notes.txt", "Example\nBEGIN:VCALENDAR\nEND:VCALENDAR"],
    ["task.ics", ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//QA//EN","BEGIN:VTODO",
      "UID:qa-123","DTSTAMP:20261010T120000Z","END:VTODO","END:VCALENDAR",""].join("\r\n")],
  ] as const) {
    assert.match(await execute("write_file", { path: file, content }), /^File saved/);
    assert.equal(await readFile(join(root, file), "utf8"), content);
  }
  const event = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//QA//EN", "BEGIN:VEVENT",
    "UID:qa-456", "DTSTAMP:20261010T120000Z", "DTSTART:20261015T120000Z",
    "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  for (const prop of ["UID", "DTSTAMP", "DTSTART", "PRODID", "VERSION"]) {
    const content = event.split("\r\n").filter(line => !line.startsWith(prop + ":")).join("\r\n");
    assert.match(await execute("write_file", { path: "entry.ics", content }), /^Error:/);
  }
  assert.match(await execute("write_file", { path: "entry.ics", content: event }), /^File saved/);
  const syntax = await execute("write_file", { path: "invalid.json", content: "{'hidden': 1}" });
  assert.match(syntax, /double quotes/);
  assert.ok(!syntax.includes("hidden"));
  const meeting = { path: "calendar/slot.ics", title: "Test", start: "2028-02-29T01:15+02:00",
    end: "2028-02-29T02:15+02:00", attendees: ["qa@example.org"], description: "A\r\nLOCATION:untrusted" };
  assert.match(await execute("write_calendar", meeting), /^File saved/);
  const artifact = await readFile(join(root, meeting.path), "utf8");
  assert.match(artifact, /DTSTART:20280228T231500Z/);
  assert.match(artifact, /DTEND:20280229T001500Z/);
  assert.match(artifact, /ATTENDEE:mailto:qa@example.org/);
  assert.doesNotMatch(artifact, /^LOCATION:/m);
  for (const change of [{start:"2027-02-29T15:00Z"}, {start:"2028-01-01T10:00"},
    {end:meeting.start}, {path:"../outside.ics"}, {attendees:["qa@example.org\nX"]},
    {title:""}, {extra:true}, {path:"wrong.txt"}]) {
    assert.match(await execute("write_calendar", {...meeting, ...change}), /^Error/);
    assert.equal(await readFile(join(root, meeting.path), "utf8"), artifact);
  }
  const marker = "PRIVATE_FIXTURE";
  const issue = await execute("write_file", { path: "private.json", content: marker });
  assert.match(issue, /^Error:/);
  assert.ok(!issue.includes(marker));
  const table = [["City", "Name"], ["A, B", 'A "quote"'], ["Zürich", "two\nlines"]];
  assert.match(await execute("write_data", { path: "rows.csv", data: table }), /^File saved/);
  const csv = 'City,Name\r\n"A, B","A ""quote"""\r\nZürich,"two\nlines"\r\n';
  assert.equal(await readFile(join(root, "rows.csv"), "utf8"), csv);
  assert.match(await execute("write_data", { path: "rows.csv", data: [[1,2],[3]] }), /^Error/);
  assert.equal(await readFile(join(root, "rows.csv"), "utf8"), csv);
  const records = [{ City: "A, B", Name: 'A "quote"' }, { Name: "two\nlines", City: "Zürich" }];
  assert.match(await execute("write_data", { path: "records.csv", data: records }), /^File saved/);
  assert.equal(await readFile(join(root, "records.csv"), "utf8"), csv);
  for (const invalid of [{ City: "X" }, { City: "X", Other: "Y" },
    { City: "X", Name: "Y", more: 1 }, ["X", "Y"], { City: [], Name: false }, null]) {
    assert.match(await execute("write_data", { path: "records.csv", data: [...records, invalid] }), /^Error/);
    assert.equal(await readFile(join(root, "records.csv"), "utf8"), csv);
  }
  assert.match(await execute("write_data", { path: "records.tsv",
    data: [{ id: 0, active: false, note: "x\ty" }] }), /^File saved/);
  assert.equal(await readFile(join(root, "records.tsv"), "utf8"), 'id\tactive\tnote\r\n0\tfalse\t"x\ty"\r\n');
  const data = [{ a: true, nested: ["ä", null] }, { a: 12 }];
  for (const suffix of ["json", "ndjson"]) {
    const path = "rows." + suffix;
    assert.match(await execute("write_data", { path, data }), /^File saved/);
    const raw = await readFile(join(root, path), "utf8");
    assert.deepEqual(suffix === "json" ? JSON.parse(raw) : raw.trim().split("\n").map(line => JSON.parse(line)), data);
  }
  assert.match(await execute("copy_file", { source: "rows.csv", path: "other.csv" }), /^File saved/);
  assert.equal(await readFile(join(root, "other.csv"), "utf8"), csv);
  for (const source of ["alias", "../test", "link/fixture.txt", "absent"]) {
    assert.match(await execute("copy_file", { source, path: "other.csv" }), /^Error/);
  }
  assert.equal(await readFile(join(root, "other.csv"), "utf8"), csv);
  assert.match(await execute("write_data", { path: "link/rows.json", data }), /^Error/);
  assert.match(await execute("write_data", { path: "large.json", data: ["x".repeat(65536)] }), /^Error/);
  console.log("PASS isolated file operations, format checks and unchanged prior content");
} finally {
  await rm(root, { recursive: true, force: true });
}
