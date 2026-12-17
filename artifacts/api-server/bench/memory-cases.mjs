// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetische Kontrollakten. Pro Lauf nur ein Satz in einer leeren Testdatenbank.
import assert from "node:assert/strict";

const sets = {
  development: {
    names: "Anker Birke Choral Düne Eiche Falke Garten Hafen Insel Juwel Kiesel Lampe Markt Nelke Oase Perle Quarz Reise Segel Tanne",
    fields: ["Liefertermin", "Lagerort", "Freigabe", "Vertragsende", "Reisekosten"],
    unknown: ["Telefonnummer", "Gründungsjahr", "Öffnungszeiten", "Adresse", "Kontostand"],
    templates: ["Wann gilt", "Was steht fest über", "Suche", "Welche Angaben betreffen"],
  },
  validation: {
    names: "Amethyst Brücke Cello Dachs Elster Fichte Granit Horizont Igel Jasmin Küste Linde Mühle Nachtigall Orgel Pfirsich Rabe Sonne Trommel Veilchen",
    fields: ["Wartungsfenster", "Zahlungsziel", "Schichtbeginn", "Rücksendefrist", "Einkaufspreis"],
    unknown: ["Ansprechpartner", "Jahresumsatz", "Kleidergröße", "Webadresse", "Rechtsform"],
    templates: ["Nenne bitte", "Was wissen wir über", "Originalauszüge zum Thema", "Welche Fakten gibt es über"],
  },
};

export async function evaluateCases(client, search, split) {
  if (split === "scale") {
    // Twelve months of distractions, near names, two languages, replaced and physically deleted facts.
    await client.query(`INSERT INTO lukas_memories(content,category,importance,created_at)
      SELECT (CASE WHEN n%2=0 THEN 'Vorgang ' ELSE 'Project ' END) || (n+30000) ||
        ' · ' || (ARRAY['Amethyste','Jasmine','Raben','Orgelbau','Küsten'])[1+n%5] ||
        (CASE WHEN n%2=0 THEN ' · maintenance window' ELSE ' · Zahlungsziel' END),
        'business', 5, now()- (n%365)*interval '1 day' FROM generate_series(1,20000) n`);
    const {rows:[deleted]} = await client.query("INSERT INTO lukas_memories(content,category,importance) VALUES ('Silberzeder Kobaltanker','business',8) RETURNING id");
    await client.query("DELETE FROM lukas_memories WHERE id=$1", [deleted.id]);
    assert.ok(!(await search("Silberzeder Kobaltanker", 8)).some(hit => hit.kind==="memory" && hit.id===deleted.id));
  }
  const set = sets[split === "scale" ? "validation" : split];
  assert.ok(set, "Unknown memory split");
  const cases = [];
  const expired = new Set();
  async function insert(text, replacement = null) {
    const { rows } = await client.query(
      `INSERT INTO lukas_memories(content,category,importance,gueltig_bis,ersetzt_durch)
       VALUES ($1,'business',7,CASE WHEN $2::integer IS NULL THEN NULL ELSE now() END,$2)
       RETURNING id`, [text, replacement]);
    return rows[0].id;
  }
  for (const [i, name] of set.names.split(" ").entries()) {
    const field = set.fields[i % set.fields.length];
    const other = set.fields[(i + 1) % set.fields.length];
    const unknown = set.unknown[i % set.unknown.length];
    const ref = "Vorgang" + (2000 + i);
    const current = await insert(`${name} · ${ref} · ${field} bestätigt am 12. März.`);
    expired.add(await insert(`${name} · ${ref} · ${field} abgelehnt am 10. März.`, current));
    const alternate = await insert(`${name} · ${other} · in Bearbeitung.`);
    const conflicting = [
      await insert(`${name} · Beschluss laut Einkauf angenommen.`),
      await insert(`${name} · Beschluss laut Vertrieb abgelehnt.`),
    ];
    cases.push(
      ["direct", `${set.templates[i % 4]} ${field} ${name}?`, [current]],
      ["unicode", `${name} ${other}`.normalize("NFD"), [alternate]],
      ["revision", `${ref} ${field}`, [current]],
      ["conflict", `Beschluss ${name}`, conflicting],
      ["unknown", `${unknown} ${name}`, []],
      ["absent", `${unknown} ${ref} Ausland`, []],
    );
  }
  assert.equal(new Set(cases.map(([, q]) => q)).size, 120);
  const passed = {};
  let leaks = 0;
  let reciprocal = 0;
  for (const [kind, question, expected] of cases) {
    const ids = (await search(question, 8)).filter(h => h.kind === "memory").map(h => h.id);
    if (ids.some(id => expired.has(id))) leaks++;
    const success = expected.length ? expected.every(id => ids.slice(0, 5).includes(id)) : !ids.length;
    passed[kind] = (passed[kind] ?? 0) + Number(success);
    if (expected.length === 1 && ids.includes(expected[0])) reciprocal += 1 / (ids.indexOf(expected[0]) + 1);
  }
  console.log(JSON.stringify({ split, cases: cases.length, perGroup: 20, passed, leaks, mrr8: reciprocal / 60 }));
  assert.equal(leaks, 0);
  for (const kind of ["direct", "unicode", "revision", "conflict"]) assert.ok(passed[kind] >= 16, kind);
  for (const kind of ["unknown", "absent"]) assert.ok(passed[kind] >= 18, kind);
}
