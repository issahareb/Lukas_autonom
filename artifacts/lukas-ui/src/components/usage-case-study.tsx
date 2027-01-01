// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { ArrowRight } from "lucide-react";
import { apiMessage } from "@/lib/api-message";
import { useLanguage } from "@/lib/i18n";
import { useCallback, useEffect, useState } from 'react';
const BASE = import.meta.env.BASE_URL.replace(/\/$/,'');
const headers = () => ({Authorization:`Bearer ${localStorage.getItem('lukas_token') ?? ''}`});
type SuccessMetrics = {
  tokensJeErfolg: number | null;
  anbieterUsdJeErfolg?: number | null;
  tokenUsdJeErfolg?: number | null;
  suchUsdJeErfolg?: number | null;
};
type CostSummary = {
  tasks:number; reviewed:number; solved:number; calls:number; failedCalls:number; missing:number;
  searches:number|null; compactResults:number|null; estimatedUsdPerSolved:number|null; reportedUsdPerSolved:number|null;
};
type Costs = {all:CostSummary; reviewed:CostSummary; discovery:CostSummary};
type Report = {
  stand:string; nachweis:{sha256:string}; methodik:{grenzen:string[]};
  aktuell:{kosten?:Costs;zeitraum:{von:string;bis:string};abdeckung:{aufrufe:number;gemessen:number;ohneMesswert:number;abgenommen:number;auftraege:number;nurBeleg:number};bereiche:{kanal:string;aufgabenart:string;model:string;phase:string;aufrufe:number;gesamt:number;ohneMesswert:number}[]};
  vorher:{kosten?:Costs;zeitraum:{von:string;bis:string}};
  vergleich:{key:string;kanal:string;aufgabenart:string;fall:string|null;bewertung:string;aenderungProzent:number|null;costChangePct?:number|null;gruende:string[];aktuell:SuccessMetrics|null;vorher:SuccessMetrics|null}[];
  abgleich:{aktuell:{passt:boolean;differenz:number};vorher:{passt:boolean;differenz:number}};
};
const verdictValue:Record<string,string>={besser:'Besser in diesen Testfällen',schlechter:'Schlechter in diesen Testfällen',aehnlich:'Ähnlich (±5 %)',nicht_belastbar:'Noch nicht belastbar'};
export default function UsageCaseStudy() {
  const { t, locale } = useLanguage();
  const number = new Intl.NumberFormat(locale,{maximumFractionDigits:1});
  const numberValue = (n: number | null) => n === null ? t("Unverified") : number.format(n);
  const money = new Intl.NumberFormat(locale, {minimumFractionDigits:2, maximumFractionDigits:9});
  const amount = (n?: number | null) => n == null ? t("Unverified") : money.format(n);
  const dollars = new Intl.NumberFormat(locale,{style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:6});
  const price = (value?:number|null) => value == null ? t("Unverified") : dollars.format(value);
  const stamp = (value:string) => new Date(value).toLocaleString(locale,{ timeZone:"UTC" }) + " UTC";
  const verdict = (code:string) => Object.prototype.hasOwnProperty.call(verdictValue, code) ? t(verdictValue[code]) : code;
  const [data,setData]=useState<Report|null>(null),[error,setError]=useState('');
  const [sourceValue,setFrom]=useState(''),[until,setUntil]=useState(''),[comparisonFrom,setComparisonFrom]=useState(''),[comparisonUntil,setComparisonUntil]=useState(''),[busy,setBusy]=useState(false);
  const load=useCallback(async(sourceValue='',until='',comparisonFrom='',comparisonUntil='')=>{
    setBusy(true);
    try {
      const params=new URLSearchParams(); if(sourceValue||until){params.set('von',sourceValue);params.set('bis',until);} if(comparisonFrom||comparisonUntil){params.set('vergleichVon',comparisonFrom);params.set('vergleichBis',comparisonUntil);}
      const r=await fetch(`${BASE}/api/lukas/verbrauch/fallstudie${params.size?'?'+params:''}`,{headers:headers()});
      if(!r.ok) throw new Error(r.status===400?t("Enter a valid period of 1 to 90 UTC days."):t("Could not load the usage comparison."));
      const b=await r.json(); if(!b.nachweis?.sha256||!Array.isArray(b.aktuell?.bereiche)) throw new Error(t("Incomplete response."));
      setData(b);setError('');
    } catch(e){setError(e instanceof Error?apiMessage(e.message, t):t("Request failed."));}
    finally{setBusy(false);}
  },[]);
  useEffect(()=>{void load();},[load]);
  const exportData=async()=>{
    if(!data)return;
    // Fetch the same selected range again, including raw receipts. Display identifies the snapshot actually exported.
    try {
      const params=new URLSearchParams({von:data.aktuell.zeitraum.von,bis:data.aktuell.zeitraum.bis,vergleichVon:data.vorher.zeitraum.von,vergleichBis:data.vorher.zeitraum.bis});
      const r=await fetch(`${BASE}/api/lukas/verbrauch/fallstudie?${params}`,{headers:headers()});if(!r.ok)throw new Error();
      const b=await r.json();setData(b);setError('');
      const url=URL.createObjectURL(new Blob([JSON.stringify(b,null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download=`LUKAS-Fallstudie-${b.aktuell.zeitraum.von}-${b.aktuell.zeitraum.bis}.json`;a.click();URL.revokeObjectURL(url);
    }catch{setError(t("Could not export usage records."));}
  };
  return <div className="card-soft rounded-3xl p-5 space-y-4" aria-label={t("Token usage comparison")}>
    <h3 className="font-semibold">{t("Is Lukas getting more efficient?")}</h3>
    <p className="text-sm text-muted-foreground">{t("Compare identical tasks with confirmed outcomes. Calls, coding and background work are separate. The default compares the last seven complete UTC days with the preceding seven.")}</p>
    <form className="flex flex-wrap gap-3 items-end" onSubmit={e=>{e.preventDefault();void load(sourceValue,until,comparisonFrom,comparisonUntil);}}>
      <label className="text-sm">{t("From (UTC)")}<input type="date" aria-label={t("Comparison start")} value={sourceValue} onChange={e=>setFrom(e.target.value)} className="mt-1 block rounded-xl border bg-background p-2"/></label>
      <label className="text-sm">{t("Through (UTC)")}<input type="date" aria-label={t("Comparison end")} value={until} onChange={e=>setUntil(e.target.value)} className="mt-1 block rounded-xl border bg-background p-2"/></label>
      <details className="w-full"><summary className="cursor-pointer text-xs">{t("Choose baseline period")}</summary><div className="mt-2 flex flex-wrap gap-3">
        <label className="text-sm">{t("Baseline from (UTC)")}<input type="date" aria-label={t("Baseline start")} value={comparisonFrom} onChange={e=>setComparisonFrom(e.target.value)} className="mt-1 block rounded-xl border bg-background p-2"/></label>
        <label className="text-sm">{t("Baseline through (UTC)")}<input type="date" aria-label={t("Baseline end")} value={comparisonUntil} onChange={e=>setComparisonUntil(e.target.value)} className="mt-1 block rounded-xl border bg-background p-2"/></label>
      </div></details>
      <button disabled={busy} className="rounded-full border px-4 py-2 text-sm">{busy?t("Loading …"):t("Compare")}</button>
    </form>
    {error&&<p role="alert" className="text-sm text-[color:var(--warn)]">{t(error)} {data?t("The previous values are still shown."):""}</p>}
    {data&&<>
      <p className="text-sm">{t("{start} to {end} compared with {from} to {to}", {start:data.aktuell.zeitraum.von,end:data.aktuell.zeitraum.bis,from:data.vorher.zeitraum.von,to:data.vorher.zeitraum.bis})}</p>
      <p className="text-sm">{t("Complete token records for {measured} of {calls} calls · {accepted} of {jobs} tasks reviewed.",
        {measured:numberValue(data.aktuell.abdeckung.gemessen),calls:numberValue(data.aktuell.abdeckung.aufrufe),accepted:numberValue(data.aktuell.abdeckung.abgenommen),jobs:numberValue(data.aktuell.abdeckung.auftraege)})}</p>
      {data.aktuell.kosten && <section className="space-y-2 border-t pt-4 text-sm">
        <h4 className="font-semibold">{t("Model cost per confirmed solution")}</h4>
        <p>{t("Reviewed tasks only. Includes unsuccessful tasks, retries and child jobs. Excludes infrastructure and external tool fees.")}</p>
        <p className="font-medium tabular-nums">{t("Estimated USD at model rates")} · {price(data.vorher.kosten?.reviewed.estimatedUsdPerSolved)} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /> {price(data.aktuell.kosten.reviewed.estimatedUsdPerSolved)}</p>
        <p className="tabular-nums">{t("Provider-reported USD, not an invoice")} · {price(data.vorher.kosten?.reviewed.reportedUsdPerSolved)} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /> {price(data.aktuell.kosten.reviewed.reportedUsdPerSolved)}</p>
        <p>{t("Confirmed solutions {solved}/{reviewed} · Model attempts {calls} · Failed {failed}",{
          solved:number.format(data.aktuell.kosten.reviewed.solved),reviewed:number.format(data.aktuell.kosten.reviewed.reviewed),
          calls:number.format(data.aktuell.kosten.reviewed.calls),failed:number.format(data.aktuell.kosten.reviewed.failedCalls)})}</p>
        {data.aktuell.kosten.reviewed.missing>0 && <p className="text-[color:var(--warn)]">{t("Incomplete cost evidence for {count} reviewed tasks. No estimate for this group.",{count:number.format(data.aktuell.kosten.reviewed.missing)})}</p>}
        {data.aktuell.kosten.discovery.tasks>0 && <p>{t("Tasks with tool discovery · {tasks} reviewed · {compact} of {searches} results compact · estimated cost per solution {cost}",{
          tasks:number.format(data.aktuell.kosten.discovery.tasks),compact:numberValue(data.aktuell.kosten.discovery.compactResults),
          searches:numberValue(data.aktuell.kosten.discovery.searches),cost:price(data.aktuell.kosten.discovery.estimatedUsdPerSolved)})}</p>}
        <p className="text-xs text-muted-foreground">{t("Previous and current periods. The task mix can differ. Percentage comparisons require matching cases and confirmed outcomes.")}</p>
      </section>}
      {data.aktuell.abdeckung.ohneMesswert>0&&<p className="text-sm text-[color:var(--warn)]">{data.aktuell.abdeckung.ohneMesswert===1?t("One call lacks a complete usage record. Its cost is unknown."):t("{count} calls lack complete usage records. Their costs are unknown.",{count:numberValue(data.aktuell.abdeckung.ohneMesswert)})}</p>}
      {(!data.abgleich.aktuell.passt||!data.abgleich.vorher.passt)&&<p className="text-sm text-[color:var(--warn)]">{t("Daily totals and individual records differ. The export identifies historical or missing records.")}</p>}
      {data.vergleich.length>0&&<p className="text-xs text-muted-foreground">{t("Costs include failed attempts and exclude infrastructure. Older receipts may combine tokens and searches. Estimates can differ from invoices.")}</p>}
      {data.vergleich.length?data.vergleich.map(v=><div key={v.key} className="border-t pt-3 text-sm space-y-1">
        <p className="font-medium">{v.kanal} · {v.aufgabenart}{v.fall?` · ${v.fall}`:''} · {verdict(v.bewertung)}</p>
        <p>{t("Tokens per confirmed success, including failed attempts")} · {numberValue(v.vorher?.tokensJeErfolg??null)} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /> {numberValue(v.aktuell?.tokensJeErfolg??null)}</p>
        <p>{t("Recorded model costs per confirmed success (USD)")} · {amount(v.vorher?.anbieterUsdJeErfolg)} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /> {amount(v.aktuell?.anbieterUsdJeErfolg)}</p>
        <p>{t("Estimated token costs per confirmed success (USD)")} · {amount(v.vorher?.tokenUsdJeErfolg)} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /> {amount(v.aktuell?.tokenUsdJeErfolg)}
          {v.costChangePct!=null && <span className={v.costChangePct>0?"text-[color:var(--warn)]":""}> · {v.costChangePct>0?"+":""}{number.format(v.costChangePct)} %</span>}</p>
        {(v.aktuell?.suchUsdJeErfolg != null || v.vorher?.suchUsdJeErfolg != null) &&
          <p>{t("Recorded search fees per confirmed success (USD)")} · {amount(v.vorher?.suchUsdJeErfolg)} <ArrowRight className="inline-block align-middle" size={14} aria-hidden="true" /> {amount(v.aktuell?.suchUsdJeErfolg)}</p>}
        {v.aenderungProzent!==null&&<p>{t("Change in tokens per confirmed success")} · {numberValue(v.aenderungProzent)} %</p>}
        {v.gruende.map(g=><p key={g} className="text-xs text-muted-foreground">{t(g)}</p>)}
      </div>):<p className="text-sm">{t("No comparable tasks yet.")}</p>}
      <details><summary className="cursor-pointer text-sm">{t("Usage by task type and phase")}</summary><div className="overflow-x-auto mt-3"><table className="text-left text-xs w-full"><thead><tr>{[t("Channel / task"),t("Model / phase"),t("Calls"),t("Measured tokens"),t("Missing records")].map(h=><th className="p-2" key={h}>{t(h)}</th>)}</tr></thead><tbody>{data.aktuell.bereiche.map((r,i)=><tr key={i} className="border-t"><td className="p-2">{r.kanal} · {r.aufgabenart}</td><td className="p-2">{r.model} · {r.phase}</td><td className="p-2">{numberValue(r.aufrufe)}</td><td className="p-2">{r.aufrufe > r.ohneMesswert ? numberValue(r.gesamt) : t("Unverified")}</td><td className="p-2">{numberValue(r.ohneMesswert)}</td></tr>)}</tbody></table></div></details>
      <details><summary className="cursor-pointer text-sm">{t("What the figures show")}</summary><p className="mt-2 text-xs text-muted-foreground">{t("This comparison covers repeated identical cases. It cannot establish savings across all use. Context sizes are measured in characters.")}</p>{data.methodik.grenzen.map(g=><p key={g} className="mt-2 text-xs text-muted-foreground">{t(g)}</p>)}</details>
      <button type="button" onClick={exportData} className="rounded-full border px-4 py-2 text-sm">{t("Export raw records as JSON")}</button>
      <p className="text-xs text-muted-foreground break-all">{t("Record SHA-256")} · {data.nachweis.sha256} · {t("Updated")} {stamp(data.stand)}</p>
    </>}
  </div>;
}
