// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// Synthetic follow-up regression set, separate from the original 64 cases.
// This measures evidence retrieval and context warnings, never answer accuracy.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const scenarios = [
  ["Maja", "Womit fährt Maja zum Kurs?", "Maja nutzt einen Fahrdienst des Vereins.", "Maja organisiert den Kurs am Mittwoch."],
  ["Cedric", "Wo schläft Cedric im Ferienlager?", "Cedric hat einen Schlafplatz im Dachgeschoss.", "Cedric hilft im Ferienlager."],
  ["Selin", "Womit wäscht Selin die Gardinen?", "Selin verwendet ein Waschmittel für empfindliche Stoffe.", "Selin hat die Gardinen neu gekauft."],
  ["Levin", "Womit läuft Levin beim Training?", "Levin hat leichte Laufschuhe für die Strecke.", "Levin erscheint pünktlich beim Training."],
  ["Frieda", "Womit gräbt Frieda im Garten?", "Frieda nutzt eine Grabegabel.", "Frieda pflegt im Garten drei Blumenbeete."],
  ["Malik", "Wie trägt Malik die Kisten?", "Malik verwendet einen Tragegurt.", "Malik hat die Kisten im Mai gekauft."],
];

const subjects = [
  ["Becker","Liefertermin","Kundennummer"],
  ["Yun","Bestellnummer","Bestellwert"],
  ["Mertens","Anzahlung","Abholtag"],
  ["Aalto","Vertragsbeginn","Bestandszahl"],
  ["Noack","Rückrufzeit","Adresse"],
  ["Silva","Bürostandort","Lagerplatz"],
];

export async function evaluate(pool, search, context) {
  assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/memory_guard_[a-f0-9]{32}$/);
  const rows = [];
  async function set(notes, facts = []) {
    await pool.query("TRUNCATE lukas_memories, lukas_claims, lukas_episodes RESTART IDENTITY CASCADE");
    for (const [text, importance = 6, category = "fact"] of notes)
      await pool.query("INSERT INTO lukas_memories(content,category,importance,created_at) VALUES ($1,$2,$3,current_date)", [text, category, importance]);
    for (const [subject, predicate, value, status = "verified"] of facts)
      await pool.query("INSERT INTO lukas_claims(subject,predicate,value,confidence,status,evidence_level,source_type,observed_at) VALUES($1,$2,$3,0.9,$4,2,'chat',current_date)", [subject,predicate,value,status]);
  }
  function note(id, pass, hits = []) {
    rows.push({ id, pass:!!pass, returned: hits.length, scores: hits.slice(0,3).map(h=>Number(h.score.toFixed(4))) });
  }
  for (const [name,q,correct,other] of scenarios) {
    await set([[other,5],[correct]]);
    const hits = await search(q,6);
    note("action-"+name,hits[0]?.text.includes(correct) && hits.some(h=>h.text.includes(other)),hits);
    await set([[correct,6],["Die bestätigte Aussage lautet: "+q.slice(0,-1)+". Heute gilt eine Ausnahme.",9]]);
    const direct = await search(q,6);
    note("exact-"+name,direct[0]?.text.includes("Ausnahme"),direct);
    await set([[correct.replace(name,"Robin")],[other]]);
    const unrelated = await search(q,6);
    note("identity-"+name,unrelated[0]?.text.includes(other),unrelated);
  }
  for (const [person,requested,other] of subjects) {
    const q = "Welche Angabe gibt es zum "+requested+" von Frau "+person+"?";
    const weak = "Frau "+person+" hat einen Eintrag zu "+other+".";
    const strong = "Frau "+person+" hat einen Eintrag zum "+requested+" im Vertrag.";
    await set([[weak]]);
    const caution=await context(q,8);
    note("unsupported-"+person,caution.includes("Teiltreffer") && caution.includes(weak));
    await set([[weak],[strong]]);
    const explicit=await context(q,8);
    note("supported-"+person,!explicit.includes("Teiltreffer") && explicit.includes(strong));
  }
  const definitions = [
    ["winterberg","kunde_a","branche","Möbelhandel"],
    ["quarzfeld","kunde_b","typ","Genossenschaft"],
    ["mondpfad","kunde_c","kategorie","Lieferant"],
    ["kronenpark","kunde_d","ist","Bildungsträger"],
  ];
  for (const [id,client,predicate,value] of definitions) {
    const q="Was weißt du über "+id+"?";
    const source=[id,"gehoert",client], target=[client,predicate,value];
    await set([], [source,target,[client,"arbeitet_an","AnderesVorhaben"]]);
    const connected=await search(q,6);
    note("verified-"+id,connected[0]?.text.includes(client) && connected[0]?.text.includes(value) && connected[0]?.text.includes("Verbindung") && !connected[0]?.text.includes("AnderesVorhaben"),connected);
    for (const status of ["retracted","unverified","contradicted"]) {
      await set([], [source,[...target,status]]);
      const untrusted=await search(q,6);
      note(status+"-"+id,untrusted[0]?.text.includes(client) && !untrusted[0]?.text.includes(value),untrusted);
    }
    await set([], [source, target, [client,predicate,"Zweite Angabe"]]);
    const ambiguous=await search(q,6);
    note("ambiguous-"+id,ambiguous[0]?.text.includes(client) && !ambiguous[0]?.text.includes(value) && !ambiguous[0]?.text.includes("Zweite Angabe"),ambiguous);
  }
  const failed = rows.filter(r=>!r.pass).map(r=>r.id);
  console.log(JSON.stringify({total:rows.length,passed:rows.length-failed.length,failed}));
  if (process.env.QA_OUTPUT) writeFileSync(process.env.QA_OUTPUT,JSON.stringify(rows,null,2)+"\n",{flag:"wx",mode:0o600});
  assert.equal(rows.length,50);
  assert.deepEqual(failed,[]);
}
