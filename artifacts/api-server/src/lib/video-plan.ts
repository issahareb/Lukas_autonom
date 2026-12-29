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
export function selectFrames(times: number[], mean: number[], local: number[], hashes?: readonly string[]) {
  if ((hashes && hashes.length!==times.length) || !times.length || times.length !== mean.length || mean.length !== local.length ||
      times.some((v,i)=>!Number.isFinite(v) || (i>0 && v<times[i-1]!))) throw Error("Invalid manifest");
  const keep = new Set<number>();
  const first = times[0]!;
  const score = (i: number) => mean[i]! + local[i]! / 4;
  const bucketOf = (i:number) => Math.floor(times[i]!-first+1e-8);
  const anchors:number[]=[];
  for (let i=0; i<times.length;) {
    const bucket = bucketOf(i);
    let end=i+1, mid=i, closest=0.5;
    while (end<times.length && bucketOf(end)===bucket) {
      const d=Math.abs(times[end]!-first-bucket-0.5);
      if (d<closest) { mid=end; closest=d; }
      end++;
    }
    keep.add(i);
    // Last picture is mandatory, including a one-frame partial second.
    const second=end===times.length ? end-1 : mid;
    keep.add(second);
    let strongest=-1;
    for (let j=i;j<end;j++) {
      if (!keep.has(j) && (strongest<0 || score(j)>score(strongest))) strongest=j;
    }
    if (strongest>=0) keep.add(strongest);
    anchors.push(i);
    if (i!==second) anchors.push(second);
    i=end;
  }
  const extras: {index:number; score:number}[]=[];
  const overlays: typeof extras=[];
  const coveredAnchors=new Set<number>();
  for (let i=1;i<times.length-1;i++) {
    if (keep.has(i)) continue;
    const flash=Math.min(mean[i]!,mean[i+1]!);
    const patch=Math.min(local[i]!,local[i+1]!);
    if (flash>=8 || patch>=70) {
      extras.push({index:i,score:flash+patch/4});
      continue;
    }
    // A small overlay can stay on screen for several frames. Look for a
    // short excursion back to the same background, without sampling it twice.
    if (!hashes || !hashes[i-1] || local[i]!<16) continue;
    let end=i+1;
    while (end<times.length && local[end]!<8 && times[end]!-times[i]!<=0.25) end++;
    if (end>=times.length || times[end]!-times[i]!>0.25 ||
        local[end]!<16 || hashes[end]!==hashes[i-1]) continue;
    let covered=false;
    for (let j=i+1;j<end;j++) {
      if (keep.has(j)) {
        coveredAnchors.add(j);
        covered=true;
        break;
      }
    }
    if (!covered) overlays.push({index:i,score:Math.min(score(i),score(end))});
  }
  // The decoder already hashes the grayscale thumbnails for the PTS manifest.
  // Exchange only quiet, repeated anchors. Keep the matching reference within
  // two seconds, the strongest change in each bucket and both endpoints.
  const replaceable = new Map<number,number[]>();
  if (hashes) {
    const references = new Map<string,number>();
    for (const id of anchors) {
      const hash=hashes[id];
      if (!hash) continue;
      const ref=references.get(hash);
      if (ref!==undefined && times[id]!-times[ref]!<=2 && id!==times.length-1 &&
          mean[id]!<1 && local[id]!<8 && !coveredAnchors.has(id)) {
        const bucket=bucketOf(id);
        const slots=replaceable.get(bucket) ?? [];
        slots.push(id);
        replaceable.set(bucket,slots);
      } else references.set(hash,id);
    }
  }

  // Reserve same-second replacements first so a different bucket with no
  // duplicates can still use the remaining cells in the last request.
  const requestLimit=Math.ceil(keep.size/48)*48;
  const gridLimit=Math.ceil((keep.size+extras.length)/16)*16;
  let spare=Math.min(requestLimit,gridLimit)-keep.size;
  let overflow=0;
  const displaced:number[]=[];
  // Give existing flash candidates priority over newly detected overlays.
  const ranked = (items:typeof extras) => items.sort((a,b)=>b.score-a.score || a.index-b.index);
  for (const {index} of ranked(extras).concat(ranked(overlays))) {
    const slot=replaceable.get(bucketOf(index))?.pop();
    if (slot!==undefined) {
      keep.delete(slot);
      displaced.push(slot);
    } else if (spare>0) spare--;
    else { overflow++; continue; }
    keep.add(index);
  }
  // Prefer keeping the original timeline whenever the request has room.
  for (const id of displaced.slice(0,spare)) keep.add(id);
  return {indexes:[...keep].sort((a,b)=>a-b), overflow};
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
