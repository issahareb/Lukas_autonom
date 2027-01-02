// SPDX-FileCopyrightText: 2027 Issa Hareb
// SPDX-License-Identifier: AGPL-3.0-only

// Only coarse categories and a validated public-style target. No tool arguments,
// browsing tokens, prompts, model output or reasoning in the status channel.
function category(tool:string) {
  if(tool.startsWith("github_"))return "github";
  if(tool==="web_search" || tool.includes("research"))return "search";
  if(tool.startsWith("browser") || tool==="fetch_url" || tool==="browse_page")return "browser";
  if(tool.includes("memory"))return "memory";
  if(tool.includes("email"))return "mail";
  if(tool.includes("command") || tool.includes("computer"))return "computer";
  if(tool.startsWith("mcp"))return "connector";
  return "tool";
}
function destination(tool:string,input:Record<string,unknown>) {
  if(tool.startsWith("github_") && typeof input.repo==="string" &&
    /^(?:[a-z0-9-]{1,39}\/)?[a-z0-9_.-]{1,100}$/i.test(input.repo))
    return input.repo+(Number.isSafeInteger(input.pull)?" #"+input.pull:"");
  if(category(tool)==="browser") {
    const first=Array.isArray(input.schritte)?input.schritte[0]:undefined;
    const url=input.url??first?.url;
    try { if(typeof url==="string" && /^https?:\/\//.test(url))return new URL(url).hostname.slice(0,120); } catch {}
  }
  return "";
}

function asksGitRead(text:string) {
  return /\b(?:git\s*hub|repos?(?:itory)?|pull[\s-]*requests?|prs?\b)/i.test(text) &&
    /(?:prüf|pruef|vergleich|check|review|analyse|analysier|öffne|oeffne|lies|zeig|schaue?|sieh|status|read|open|compare|\/pull\/\d+|#\d+)/i.test(text);
}

// A completed voice turn has no pending worker behind a holding phrase.
// Keep clarifications, concrete blockers and normal conversational answers.
export function voiceAnswer(question:string,answer:string,read:boolean,blocked:boolean,en=false) {
  const holding=answer.length<320 && /(?:moment|warte|augenblick|bin (?:dran|dabei)|kümmer|prüfe das|schau|please wait|i.m (?:on it|working on it))/i.test(answer) &&
    /^(?:(?:ok(?:ay)?|klar|ja|gerne?|sure|yes|bitte|kurz|noch|einen?|kleinen?|moment(?: mal)?|augenblick|warte(?: mal)?|ich (?:bin (?:dran|dabei)|kümmer[e]? mich darum|prüfe das|schau[e]? (?:mal )?nach)|mach ich|please wait|one moment|i.m (?:on it|working on it)|just a moment)[\s,!.…-]*)+$/i.test(answer.trim());
  if(!read && asksGitRead(question) && !answer.trim().endsWith("?") &&
      !/(?:fehlt|kein(?:en)? zugriff|nicht verfügbar|kann.{0,30}nicht|nicht erreichbar|unable|cannot|no access|denied|rate limit|403|404|429)/i.test(answer)) {
    if(blocked)return en?"GitHub read failed. I couldn't verify the requested data.":"Der GitHub-Abruf ist fehlgeschlagen. Ich konnte die angefragten Daten nicht bestätigen.";
    return en?"No matching GitHub read was confirmed. Check repository access and specify owner, repository and PR number.":"Kein passender GitHub-Abruf bestätigt. Ich brauche Zugriff auf das Repository, den Eigentümer, den Repository-Namen und bei einer PR die Nummer.";
  }
  if(holding)return en?"I received no final result and cannot confirm further progress.":"Ich habe kein abschließendes Ergebnis erhalten und kann keinen weiteren Fortschritt bestätigen.";
  return answer;
}

export class IPhoneWork {
  private sequence=0;
  private since=Date.now();
  private rows:{id:number;kind:string;target:string;state:string}[]=[];
  private phase="idle";
  private waitingForGitHub=false;
  private readGitHub=false;
  private wantsPull=false;
  private generation=0;
  input() {
    this.generation++;
    this.rows=[];
    this.changed("idle");
  }
  private gitBlocked=false;
  private changed(phase:string) { this.phase=phase;this.since=Date.now(); }
  begin(question:string) {
    this.input();
    this.wantsPull=/\b(?:pull[\s-]*requests?|prs?\b|pull\/\d+)/i.test(question);
    this.waitingForGitHub=asksGitRead(question);
    this.readGitHub=false;
    this.gitBlocked=false;
    this.changed("accepted");
  }
  thinking() { this.changed("thinking"); }
  start(tool:string,input:Record<string,unknown>) {
    const ticket=this.generation;
    const row={id:++this.sequence,kind:category(tool),target:destination(tool,input),state:"running"};
    this.rows.push(row);
    this.rows=this.rows.slice(-8);
    this.changed("working");
    return (ok:boolean,result:string)=>{
      if(ticket!==this.generation)return;
      if(tool==="github_read_path" && input.pull!==undefined) {
        try {
          const proof=JSON.parse(result.split("\n\n")[0]);
          ok=ok && Array.isArray(proof.files) && typeof proof.source==="string" &&
            proof.source.endsWith("/pull/"+input.pull) && /^[a-f0-9]{40}$/i.test(proof.head);
        } catch { ok=false; }
      }
      row.state=ok?"returned":"failed";
      if(row.kind==="github" || row.target==="github.com" || row.target==="api.github.com") {
        if(!ok)this.gitBlocked=true;
        else if(!this.wantsPull || tool==="github_read_path" && input.pull!==undefined)
          this.readGitHub=true;
      }
      this.changed(this.rows.some(r=>r.state==="running")?"working":"evaluating");
    };
  }
  finish(approval:boolean) {
    this.changed(approval?"approval":this.waitingForGitHub && !this.readGitHub
      ? this.gitBlocked?"access":"unverified":this.rows.length?"answered":"noTools");
  }
  failed() {
    this.generation++;
    for(const row of this.rows)if(row.state==="running")row.state="failed";
    this.changed("failed");
  }
  snapshot() {
    return {phase:this.phase,seconds:Math.max(0,Math.floor((Date.now()-this.since)/1000)),
      rows:this.rows.map(r=>({...r}))};
  }
}
