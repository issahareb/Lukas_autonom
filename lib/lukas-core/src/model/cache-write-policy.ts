// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0

// State belongs to one job, model, credential and conversation. Only learn
// from completed, actually billed requests. No evaluation or warm-up calls.
export type WritePlan = "automatic" | "stable" | "none";
type Rates = {fresh:number; read:number; write:number};
type Reading = { rein:number; cacheRead?:number; cacheWrite?:number; measured?:boolean };
export class WritePolicy {
  private misses=0;
  private left=0;
  private backoff=0;
  private noReads=0;

  plan():WritePlan {
    if (!this.left) return "automatic";
    return this.noReads>=4 && this.backoff>=4 ? "none" : "stable";
  }

  observe(plan:WritePlan, usage:Reading, repeated:boolean, rates?:Rates) {
    // Don't let a late parallel response consume a newer pause.
    if(plan!==this.plan()) return;
    const {rein:sent,cacheRead:read,cacheWrite:written}=usage;
    if(!usage.measured || read===undefined || written===undefined ||
        ![sent,read,written].every(n=>Number.isSafeInteger(n) && n>=0) ||
        sent<2000 || read+written>sent || !repeated) {
      this.reset();
      return;
    }
    if (!rates || ![rates.fresh,rates.read,rates.write].every(n=>Number.isSafeInteger(n) && n>=0) ||
        rates.write<=rates.fresh || rates.read>=rates.fresh) {
      this.reset();
      return;
    }
    // A write replaces ordinary input. Only the surcharge is avoidable.
    // Preserve automatic caching when the read discount pays for writes.
    const premium=written*(rates.write-rates.fresh);
    const discount=read*(rates.fresh-rates.read);
    if ((read>0 && discount>=premium) || read*5>=sent) { this.reset(); return; }
    this.noReads=read===0 ? this.noReads+1 : 0;
    if(plan!=="automatic") {
      this.left--;
      return;
    }
    if (written<=sent/2) { this.reset(); return; }
    if (++this.misses>=2) {
      this.backoff=Math.min(8,this.backoff ? this.backoff*2 : 2);
      this.left=this.backoff;
      this.misses=0;
    }
  }

  private reset() {
    this.misses=0;
    this.left=0;
    this.noReads=0;
    this.backoff=0;
  }
}
