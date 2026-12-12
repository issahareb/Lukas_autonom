import {createRoot} from "react-dom/client";
import {LukasAvatar} from "../../artifacts/lukas-ui/src/components/lukas-avatar";

const root=createRoot(document.getElementById("cockpit"));
const avatar=createRoot(document.querySelector(".hero-avatar"));
const labels={queued:"In Warteschlange",running:"In Arbeit",paused:"Pausiert",canceled:"Abgebrochen",blocked:"Blockiert",uncertain:"Ausgang unklar · vor Wiederholung prüfen",failed:"Fehlgeschlagen",completed:"Abgeschlossen"};
export function renderCockpit({state,agent,act,api,load}){
 const perform=(id,action)=>act(async()=>{await api("/api/control",{id,action});await load()});
 const download=({id,kind})=>act(async()=>{
   const r=await api("/api/artifact",{id});
   const a=document.createElement("a");
   a.download=id+".jpg";a.href="data:"+kind+";base64,"+r.body;a.click();
 });
 avatar.render(<LukasAvatar className="robot" mood={state.jobs.some(j=>j.state==="running")?"thinking":"idle"}/>);
 root.render(<>
  <h3>Geplante Aufträge</h3>
  <p>Der Auftrag aus dem Chat läuft zum gewählten Zeitpunkt mit den dann gültigen Rechten. Freigabeänderungen stoppen offene Aufträge.</p>
  <form onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.target);
    act(async()=>{
      const query=document.getElementById("prompt").value.trim();
      if(!query||!agent)throw Error("Bitte Agent und Auftrag im Chat angeben.");
      const date=key=>data.get(key)?new Date(data.get(key)).toISOString():undefined;
      await api("/api/jobs",{agent,query,model:document.getElementById("model").value,due:date("due"),deadline:date("deadline"),priority:Number(data.get("priority")),dependency:data.get("dependency")});
      await load();
    });
  }}>
  <div className="grid">
  <label>Start · leer für sofort<input type="datetime-local" name="due"/></label>
  <label>Frist<input type="datetime-local" name="deadline"/></label>
  <label>Priorität<select name="priority"><option value="0">Normal</option><option value="2">Hoch</option></select></label>
  <label>Voraussetzung<select name="dependency"><option value="">Keine</option>{state.jobs.map(j=><option key={j.id} value={j.id}>{j.query.slice(0,40)}</option>)}</select></label>
  </div><button disabled={!agent||!state.models.length}>Auftrag einplanen</button></form>
  <div className="scroll" aria-live="polite">{!state.jobs.length&&<p>Noch keine geplanten Aufträge.</p>}
  {state.jobs.map(j=><article key={j.id} className="entry"><strong>{j.agent} · {labels[j.state]}</strong>
   <div>{j.query}</div><small>{new Date(j.due).toLocaleString("de-DE")} · {j.channel}</small>
   {j.result&&<p>{j.result}</p>}
   <div className="row">{j.state==="queued"&&<button onClick={()=>perform(j.id,"pause")}>Pause</button>}
   {j.state==="paused"&&<button onClick={()=>perform(j.id,"resume")}>Fortsetzen</button>}
   {["queued","paused","running"].includes(j.state)&&<button className="secondary" onClick={()=>perform(j.id,"cancel")}>Abbrechen</button>}</div>
  </article>)}</div>
  <h3>Computer</h3>
  {state.artifacts.length?state.artifacts.map(a=><button key={a.id} onClick={()=>download(a)}>Screenshot · {a.run_id.slice(0,8)}</button>):<p>Keine persönlichen Screenshots verfügbar.</p>}
  <details><summary>Modell- und Werkzeugaufrufe ({state.steps.length})</summary><div className="scroll">
  {state.steps.map(s=><div key={s.id} className="entry">{s.run_id.slice(0,8)} · {s.agent} · {s.operation} · {s.status} {s.usage&&<small>Ein {s.usage.rein} · Aus {s.usage.raus} · Cache gelesen {s.usage.cacheRead} / geschrieben {s.usage.cacheWrite}</small>}</div>)}</div></details>
 </>);
}
