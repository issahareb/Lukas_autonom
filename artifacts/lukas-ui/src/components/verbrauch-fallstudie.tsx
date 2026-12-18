// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useSprache } from "@/lib/i18n";
import { useCallback, useEffect, useState } from 'react';
const BASE = import.meta.env.BASE_URL.replace(/\/$/,'');
const headers = () => ({Authorization:`Bearer ${localStorage.getItem('lukas_token') ?? ''}`});
type Bericht = {
  stand:string; nachweis:{sha256:string}; methodik:{grenzen:string[]};
  aktuell:{zeitraum:{von:string;bis:string};abdeckung:{aufrufe:number;gemessen:number;ohneMesswert:number;abgenommen:number;auftraege:number;nurBeleg:number};bereiche:{kanal:string;aufgabenart:string;model:string;phase:string;aufrufe:number;gesamt:number;ohneMesswert:number}[]};
  vorher:{zeitraum:{von:string;bis:string}};
  vergleich:{key:string;kanal:string;aufgabenart:string;fall:string|null;bewertung:string;aenderungProzent:number|null;gruende:string[];aktuell:{tokensJeErfolg:number|null}|null;vorher:{tokensJeErfolg:number|null}|null}[];
  abgleich:{aktuell:{passt:boolean;differenz:number};vorher:{passt:boolean;differenz:number}};
};
const urteil:Record<string,string>={besser:'Besser in diesen Testfällen',schlechter:'Schlechter in diesen Testfällen',aehnlich:'Ähnlich (±5 %)',nicht_belastbar:'Noch nicht belastbar'};
export default function VerbrauchFallstudie() {
  const { t, locale } = useSprache();
  const number = new Intl.NumberFormat(locale,{maximumFractionDigits:1});
  const zahl = (n: number | null) => n === null ? t("Nicht belegt") : number.format(n);
  const stamp = (value:string) => new Date(value).toLocaleString(locale,{ timeZone:"UTC" }) + " UTC";
  const verdict = (code:string) => Object.prototype.hasOwnProperty.call(urteil, code) ? t(urteil[code]) : code;
  const [daten,setDaten]=useState<Bericht|null>(null),[fehler,setFehler]=useState('');
  const [von,setVon]=useState(''),[bis,setBis]=useState(''),[vergleichVon,setVergleichVon]=useState(''),[vergleichBis,setVergleichBis]=useState(''),[busy,setBusy]=useState(false);
  const laden=useCallback(async(von='',bis='',vergleichVon='',vergleichBis='')=>{
    setBusy(true);
    try {
      const params=new URLSearchParams(); if(von||bis){params.set('von',von);params.set('bis',bis);} if(vergleichVon||vergleichBis){params.set('vergleichVon',vergleichVon);params.set('vergleichBis',vergleichBis);}
      const r=await fetch(`${BASE}/api/lukas/verbrauch/fallstudie${params.size?'?'+params:''}`,{headers:headers()});
      if(!r.ok) throw new Error(r.status===400?t("Bitte gültigen Zeitraum von 1 bis 90 UTC-Tagen angeben."):t("Fallstudie konnte nicht geladen werden."));
      const b=await r.json(); if(!b.nachweis?.sha256||!Array.isArray(b.aktuell?.bereiche)) throw new Error(t("Unvollständige Antwort."));
      setDaten(b);setFehler('');
    } catch(e){setFehler(e instanceof Error?apiMessage(e.message, t):t("Abruf fehlgeschlagen."));}
    finally{setBusy(false);}
  },[]);
  useEffect(()=>{void laden();},[laden]);
  const exportieren=async()=>{
    if(!daten)return;
    // Fetch the same selected range again, including raw receipts. Display identifies the snapshot actually exported.
    try {
      const params=new URLSearchParams({von:daten.aktuell.zeitraum.von,bis:daten.aktuell.zeitraum.bis,vergleichVon:daten.vorher.zeitraum.von,vergleichBis:daten.vorher.zeitraum.bis});
      const r=await fetch(`${BASE}/api/lukas/verbrauch/fallstudie?${params}`,{headers:headers()});if(!r.ok)throw new Error();
      const b=await r.json();setDaten(b);setFehler('');
      const url=URL.createObjectURL(new Blob([JSON.stringify(b,null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download=`LUKAS-Fallstudie-${b.aktuell.zeitraum.von}-${b.aktuell.zeitraum.bis}.json`;a.click();URL.revokeObjectURL(url);
    }catch{setFehler(t("Belegexport fehlgeschlagen."));}
  };
  return <div className="card-soft rounded-3xl p-5 space-y-4" aria-label={t("Token-Fallstudie")}>
    <h3 className="font-semibold">{t("Wird Lukas effizienter?")}</h3>
    <p className="text-sm text-muted-foreground">{t("Vergleich gleicher Aufgaben mit bestätigtem Ergebnis. Telefonie, Coding und Hintergrundarbeit bleiben getrennt. Standard: letzte sieben abgeschlossene UTC-Tage gegen die sieben davor.")}</p>
    <form className="flex flex-wrap gap-3 items-end" onSubmit={e=>{e.preventDefault();void laden(von,bis,vergleichVon,vergleichBis);}}>
      <label className="text-sm">{t("Von (UTC)")}<input type="date" aria-label={t("Fallstudie von")} value={von} onChange={e=>setVon(e.target.value)} className="mt-1 block rounded-xl border bg-background p-2"/></label>
      <label className="text-sm">{t("Bis (UTC)")}<input type="date" aria-label={t("Fallstudie bis")} value={bis} onChange={e=>setBis(e.target.value)} className="mt-1 block rounded-xl border bg-background p-2"/></label>
      <details className="w-full"><summary className="cursor-pointer text-xs">{t("Eigenen Basiszeitraum wählen")}</summary><div className="mt-2 flex flex-wrap gap-3">
        <label className="text-sm">{t("Basis von (UTC)")}<input type="date" aria-label={t("Basis von")} value={vergleichVon} onChange={e=>setVergleichVon(e.target.value)} className="mt-1 block rounded-xl border bg-background p-2"/></label>
        <label className="text-sm">{t("Basis bis (UTC)")}<input type="date" aria-label={t("Basis bis")} value={vergleichBis} onChange={e=>setVergleichBis(e.target.value)} className="mt-1 block rounded-xl border bg-background p-2"/></label>
      </div></details>
      <button disabled={busy} className="rounded-full border px-4 py-2 text-sm">{busy?t("Lädt …"):t("Vergleichen")}</button>
    </form>
    {fehler&&<p role="alert" className="text-sm text-[color:var(--warn)]">{t(fehler)} {daten?t("Die vorherigen Werte bleiben angezeigt."):""}</p>}
    {daten&&<>
      <p className="text-sm">{t("{start} bis {end} gegen {from} bis {to}", {start:daten.aktuell.zeitraum.von,end:daten.aktuell.zeitraum.bis,from:daten.vorher.zeitraum.von,to:daten.vorher.zeitraum.bis})}</p>
      <p className="text-sm">{t("{measured} von {calls} Aufrufen mit vollständigen Tokenwerten · {accepted} von {jobs} Aufträgen abgenommen.",
        {measured:zahl(daten.aktuell.abdeckung.gemessen),calls:zahl(daten.aktuell.abdeckung.aufrufe),accepted:zahl(daten.aktuell.abdeckung.abgenommen),jobs:zahl(daten.aktuell.abdeckung.auftraege)})}</p>
      {daten.aktuell.abdeckung.ohneMesswert>0&&<p className="text-sm text-[color:var(--warn)]">{daten.aktuell.abdeckung.ohneMesswert===1?t("Ein Aufruf ohne vollständigen Nutzungsbeleg. Seine Kosten sind unbekannt."):t("{count} Aufrufe ohne vollständigen Nutzungsbeleg. Ihre Kosten sind unbekannt.",{count:zahl(daten.aktuell.abdeckung.ohneMesswert)})}</p>}
      {(!daten.abgleich.aktuell.passt||!daten.abgleich.vorher.passt)&&<p className="text-sm text-[color:var(--warn)]">{t("Tagesaggregate und Einzelbelege stimmen nicht vollständig überein. Historische oder fehlende Belege sind im Export erkennbar.")}</p>}
      {daten.vergleich.length?daten.vergleich.map(v=><div key={v.key} className="border-t pt-3 text-sm space-y-1">
        <p className="font-medium">{v.kanal} · {v.aufgabenart}{v.fall?` · ${v.fall}`:''} · {verdict(v.bewertung)}</p>
        <p>{t("Tokens je bestätigtem Erfolg, inklusive Fehlversuchen")} · {zahl(v.vorher?.tokensJeErfolg??null)} → {zahl(v.aktuell?.tokensJeErfolg??null)}</p>
        {v.aenderungProzent!==null&&<p>{t("Beobachtete Änderung")} · {zahl(v.aenderungProzent)} %</p>}
        {v.gruende.map(g=><p key={g} className="text-xs text-muted-foreground">{t(g)}</p>)}
      </div>):<p className="text-sm">{t("Noch keine vergleichbaren Aufträge vorhanden.")}</p>}
      <details><summary className="cursor-pointer text-sm">{t("Verbrauch nach Aufgabenart und Phase")}</summary><div className="overflow-x-auto mt-3"><table className="text-left text-xs w-full"><thead><tr>{[t("Kanal / Aufgabe"),t("Modell / Phase"),t("Aufrufe"),t("Gemessene Tokens"),t("Ohne Beleg")].map(h=><th className="p-2" key={h}>{t(h)}</th>)}</tr></thead><tbody>{daten.aktuell.bereiche.map((r,i)=><tr key={i} className="border-t"><td className="p-2">{r.kanal} · {r.aufgabenart}</td><td className="p-2">{r.model} · {r.phase}</td><td className="p-2">{zahl(r.aufrufe)}</td><td className="p-2">{r.aufrufe > r.ohneMesswert ? zahl(r.gesamt) : t("Nicht belegt")}</td><td className="p-2">{zahl(r.ohneMesswert)}</td></tr>)}</tbody></table></div></details>
      <details><summary className="cursor-pointer text-sm">{t("Was die Messung belegt")}</summary><p className="mt-2 text-xs text-muted-foreground">{t("Die Bewertung gilt für wiederholte identische Testfälle. Sie beweist keine kausale Einsparung im gesamten Betrieb. Kontextgrößen werden in Zeichen gemessen, nicht in erfundenen Tokenanteilen.")}</p>{daten.methodik.grenzen.map(g=><p key={g} className="mt-2 text-xs text-muted-foreground">{t(g)}</p>)}</details>
      <button type="button" onClick={exportieren} className="rounded-full border px-4 py-2 text-sm">{t("Rohbelege als JSON exportieren")}</button>
      <p className="text-xs text-muted-foreground break-all">{t("Beleg SHA-256")} · {daten.nachweis.sha256} · {t("Stand")} {stamp(daten.stand)}</p>
    </>}
  </div>;
}
