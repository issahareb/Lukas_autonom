// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Offline adapter for two analyzeUsage snapshots and independent reviews.
// No side is executable. No raw texts or user identifiers are exported.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const [baseline,candidate,review] = process.argv.slice(2).map(p=>JSON.parse(readFileSync(p,"utf8")));
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
function index(snapshot) {
  const rows=new Map();
  if (!snapshot.zeitraum?.vollstaendig || snapshot.abdeckung?.ohneAuftrag!==0 ||
      snapshot.abdeckung?.ohneMesswert!==0 || snapshot.abdeckung?.ohneNachweis!==0 ||
      snapshot.abdeckung?.nurBeleg!==0 || snapshot.abdeckung?.nichtAbgeschlossen!==0)
    throw Error("Incomplete usage period");
  for (const row of snapshot.auftraege) {
    const study=row.messung?.fallstudie;
    if (!study) continue;
    const key=hash([row.quelle,row.messung.aufgabenart,study.serie,study.fall,study.abnahme]);
    if (!study.serie || !study.fall || !study.abnahme || rows.has(key))
      throw Error("Missing or repeated scenario");
    rows.set(key,row);
  }
  return rows;
}
const old=index(baseline), next=index(candidate);
if (!old.size || old.size!==next.size) throw Error("Different task sets");
function observation(row, side, id) {
  const verdict=row?.abnahme?.ergebnis;
  const cost=row?.kosten;
  if (!row?.abgeschlossen || !row.vollGemessen || !cost?.countsMatch || !cost.tracked ||
      !["erfolgreich","fehlgeschlagen"].includes(verdict) || !row.abnahme.beleg ||
      !side || side.root!==row.id || !side.fixture || side.reviewed!==true ||
      !Number.isSafeInteger(cost.reportedMicros) || cost.reportedMicros<0)
    throw Error("Unconfirmed evidence for "+id);
  const measuredAt=Date.parse(row.gestartetAt);
  if (!Number.isFinite(measuredAt)) throw Error("Missing timestamp");
  const hosting=side.additionalHostingMicros??0;
  if (!Number.isSafeInteger(hosting) || hosting<0 || !Number.isSafeInteger(cost.reportedMicros+hosting))
    throw Error("Invalid allocated compute for "+id);
  return {endpointSha256:side.endpointSha256,includesHosting:side.includesHosting===true,
    additionalHostingMicros:hosting,fixture:side.fixture,costBasis:review.costBasis,task:side.task,profile:side.profile,
    singleModel:row.modelle.length===1,model:row.modelle.length===1 ? row.modelle[0] : undefined,
    metered:true,reviewed:true,solved:verdict==="erfolgreich",synthetic:side.synthetic,measuredAt,
    costMicros:cost.reportedMicros+hosting,calls:cost.calls,tokens:row.gesamt,durationMs:row.dauerMs,
    ...Object.fromEntries(["cacheReadMicros","cacheWriteMicros","toolCalls","questions","lostContext",
      "accuracy","completeness","autonomy","permissionViolations"].map(k=>[k,side[k]]))};
}
const pairs=[];
for (const [id,a] of old) {
  const b=next.get(id), judge=review.records[a.id];
  if (!b || !judge || judge.before.fixture!==judge.after.fixture || judge.before.task!==judge.after.task ||
      judge.before.profile!==judge.after.profile) throw Error("Unpaired task "+id);
  pairs.push({id,before:observation(a,judge.before,id),after:observation(b,judge.after,id)});
}
console.log(JSON.stringify({pairs,days:review.days,usdPerEur:review.usdPerEur,
  reviewRouting:review.reviewRouting===true,completeAccountDay:false}));
