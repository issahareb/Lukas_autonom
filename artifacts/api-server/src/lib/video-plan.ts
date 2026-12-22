// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

export type VideoPlan = {
  mode: "classic" | "overview" | "precision" | "detail";
  sheets: 3 | 6;
  window: 15 | 30;
  at?: number;
  region?: "center" | "top" | "bottom" | "left" | "right";
};

// Only a small set of user choices crosses the HTTP boundary. Limits, routes,
// cost policy and filter expressions are always server-owned.
export function videoPlan(mode: unknown, at?: unknown, region?: unknown): VideoPlan | null {
  if (mode !== "detail" && (at !== undefined || region !== undefined)) return null;
  switch (mode) {
    case undefined:
    case "classic": return {mode:"classic", sheets:3, window:15};
    case "overview": return {mode, sheets:3, window:30};
    case "precision": return {mode, sheets:6, window:30};
    case "detail": {
      if (at !== undefined && (typeof at !== "number" || !Number.isFinite(at) || at < 0 || at > 600))
        return null;
      if (region !== undefined && region !== "center" && region !== "top" && region !== "bottom" &&
          region !== "left" && region !== "right") return null;
      return {mode, sheets:3, window:30, at, region:region ?? "center"};
    }
    default: return null;
  }
}

// Zero-based decoder indices, independent of display order labels and nominal FPS.
export function selectFrames(times: number[], mean: number[], local: number[]) {
  if (!times.length || times.length !== mean.length || mean.length !== local.length ||
      times.some((v,i)=>!Number.isFinite(v) || (i>0 && v<times[i-1]!))) throw Error("Invalid manifest");
  const keep = new Set<number>();
  const first = times[0]!;
  const score = (i: number) => mean[i]! + local[i]! / 4;
  for (let i=0; i<times.length;) {
    const bucket = Math.floor(times[i]!-first+1e-8);
    let end=i+1, mid=i, closest=0.5;
    while (end<times.length && Math.floor(times[end]!-first+1e-8)===bucket) {
      const d=Math.abs(times[end]!-first-bucket-0.5);
      if (d<closest) { mid=end; closest=d; }
      end++;
    }
    keep.add(i);
    // Last picture is mandatory, including a one-frame partial second.
    keep.add(end===times.length ? end-1 : mid);
    let strongest=-1;
    for (let j=i;j<end;j++) {
      if (!keep.has(j) && (strongest<0 || score(j)>score(strongest))) strongest=j;
    }
    if (strongest>=0) keep.add(strongest);
    i=end;
  }
  // Recover isolated flashes in unused slots, without creating an extra request.
  const extras: {index:number; score:number}[]=[];
  for (let i=1;i<times.length-1;i++) {
    const flash=Math.min(mean[i]!,mean[i+1]!);
    const patch=Math.min(local[i]!,local[i+1]!);
    if (!keep.has(i) && (flash>=8 || patch>=70)) extras.push({index:i,score:flash+patch/4});
  }
  const spare=Math.ceil(keep.size/48)*48-keep.size;
  extras.sort((a,b)=>b.score-a.score || a.index-b.index);
  for (const candidate of extras.slice(0,spare)) keep.add(candidate.index);
  return {indexes:[...keep].sort((a,b)=>a-b), overflow: Math.max(0, extras.length-spare)};
}

// A balanced tree avoids deeply nested sums in FFmpeg. Only integer indexes
// computed here are ever included in the filter.
export function selectExpression(ids: number[]): string {
  if (!ids.length || ids.some((n,i)=>!Number.isSafeInteger(n)||n<0||(i>0&&n<=ids[i-1]!)))
    throw Error("Invalid sample ids");
  const visit = (lo:number, hi:number):string => {
    if (hi-lo===1) return "eq(n,"+ids[lo]+")";
    const m=(lo+hi)>>1;
    return "if(lt(n,"+ids[m]+"),"+visit(lo,m)+","+visit(m,hi)+")";
  };
  return "select='"+visit(0,ids.length)+"',";
}
