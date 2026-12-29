// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, createReadStream, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectFrames, videoPlan } from "../artifacts/api-server/src/lib/video-plan.ts";
import { withDecodedVideo } from "../artifacts/api-server/src/lib/video-frames.ts";
import { reviewVideo, videoAllowance, observationCount, withVideoBatch } from "../artifacts/api-server/src/lib/video-review.ts";

const real={skip:process.env.LUKAS_TEST_VIDEO!=="1",timeout:180000};
const route={provider:"local",model:"offline-only",profile:"vision",reason:"offline test"};
const ff=(args,opts={})=>execFileSync(process.env.FFMPEG_BIN||"ffmpeg",["-nostdin","-v","error",...args],
  {timeout:80000,maxBuffer:16000000,...opts});
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),"lukas-modes-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return join(dir,"clip.mov");
}
function mock(signal,group,adjust=x=>x) {
  const pcm=[],reports=[],sent=[],labels=[];
  let charges=0;
  return {pcm,reports,sent,labels,get charges(){return charges},options:{
    signal,route,question:"Describe the clip.",sheetsPerRequest:group,canContinue:()=>true,
    progress:p=>reports.push(p),record:()=>charges++,request:async input=>{
      assert.equal(input.allowFallback,false);
      assert.equal(input.tools,undefined);
      assert.equal(input.route.provider,"local");
      const [text,...media]=input.messages[1].content;
      const response={route:input.route,toolCalls:[],finishReason:"stop"};
      if(input.videoReview==="audio"){
        const wav=Buffer.from(media[0].input_audio.data,"base64");
        assert.equal(wav.readUInt32LE(24),24000);assert.equal(wav.readUInt32LE(40),wav.length-44);
        pcm.push(wav.subarray(44));sent.push("audio");
        return adjust({...response,content:text.text.includes("array of two")?'["tone","tone"]':"tone"});
      }
      assert.equal(input.videoReview,"frames");
      assert.ok(media.length>=1&&media.length<=group);
      for(const img of media) assert.match(img.image_url.url,/^data:image\/jpeg;base64,/);
      const detail=text.text.match(/view of source frame (\d+)/);
      let notes={};
      if(detail) {
        sent.push("detail");notes[detail[1]]="detail";
      } else {
        const times=JSON.parse(text.text.split("Frame numbers and seconds ")[1].split(". User interest")[0]);
        sent.push("grid");labels.push(...times);
        for(const [id] of times)notes[id]="frame "+id;
      }
      return adjust({...response,content:JSON.stringify(notes),sentImage:true});
    }
  }};
}

test("video options reject cross-mode fields and invalid offsets",()=>{
  assert.equal(videoPlan(undefined).window,15);
  assert.equal(videoPlan("precision").sheets,6);
  assert.equal(videoPlan("overview").window,30);
  assert.equal(videoPlan("detail",0,"right").at,0);
  for(const args of [["other"],[null],["detail",601],["detail",NaN],["detail",null],["detail","1"],
    ["overview",0],["precision",undefined,"top"],["detail",1,"unknown"]]) assert.equal(videoPlan(...args),null);
  const a=videoAllowance("2");assert.equal(a(-1),false);assert.equal(a(NaN),false);
  assert.equal(a(2),true);assert.equal(a(1),false);
});

test("original frame IDs survive gaps and repeated notes without fictitious ranges",async()=>{
  const clip={frameCount:3,selection:{sourceCount:30,ids:[1,15,30],overflow:1},
    sheets:[{times:[0,0.5,0.99],jpeg:async()=>"YQ=="}],audio:[]};
  const source=(content)=>mock(new AbortController().signal,3,r=>({...r,content}));
  const good=source('{"1":"time 1:00","15":"=","30":"="}');
  const ev=JSON.parse((await reviewVideo(clip,good.options)).evidence);
  assert.equal(ev.sourceFrameCount,30);assert.equal(ev.omittedCandidates,1);
  assert.deepEqual(ev.frames.map(([a,b,,,text])=>[a,b,text]),[[1,1,"time 1:00"],[15,15,"time 1:00"],[30,30,"time 1:00"]]);
  for(const s of ['{"1":"a","15":"b","15":"d","30":"c"}','{"1":"a","2":"b","3":"c"}',
    '{"1":"a","15":"b","30":"c","\\u0031":"z"}'])
    await assert.rejects(reviewVideo(clip,source(s).options),{code:"frames"});
});

test("missing second half of a 30s audio window stops before vision",async()=>{
  const clip={frameCount:1,sheets:[{times:[0],jpeg:async()=>"YQ=="}],
    audio:[{samples:720000,track:1,start:0,splitAt:15,wav:async()=>{
      const b=Buffer.alloc(46);b.writeUInt32LE(24000,24);b.writeUInt32LE(2,40);return b.toString("base64");
    }}]};
  const a=mock(new AbortController().signal,3,r=>({...r,content:'["speech",""]'}));
  await assert.rejects(reviewVideo(clip,a.options),{code:"audio"});
  assert.deepEqual(a.sent,["audio"]);
});

test("bounded flash selection retains endpoints and visibly accounts for overload",()=>{
  const pts=Array.from({length:480},(_,i)=>i/30), diff=pts.map(()=>50);
  const got=selectFrames(pts,diff,diff);
  assert.equal(got.indexes[0],0);assert.equal(got.indexes.at(-1),479);
  assert.equal(got.indexes.length,48);assert.ok(got.overflow>0);
  assert.deepEqual(selectFrames([0,0.05,0.05,0.6,1.3],[0,2,7,0,0],[0,0,0,0,0]).indexes,[0,2,3,4]);
});

test("90s MOV through all four options, every submitted ID, PCM and call cap",real,async t=>{
  const file=fixture(t);
  ff(["-f","lavfi","-i","testsrc2=size=480x270:rate=30","-f","lavfi","-i","sine=frequency=440:sample_rate=48000",
    "-t","90","-c:a","pcm_s16le","-c:v","libx264","-threads","2","-preset","ultrafast","-pix_fmt","yuv420p",
    "-b:v","8500k","-minrate","8500k","-maxrate","8500k","-bufsize","8500k","-x264-params","nal-hrd=cbr","-movflags","+faststart",file]);
  const ref=ff(["-i",file,"-map","0:a:0","-ac","1","-ar","24000","-f","s16le","pipe:1"]);
  assert.equal(ref.length,4320000);t.diagnostic("MOV bytes "+statSync(file).size);
  for(const [mode,expected,windows] of [["classic",63,6],["overview",9,3],["precision",32,3],["detail",11,3]]){
    const plan=mode==="detail"?videoPlan(mode,45,"top"):videoPlan(mode);
    const signal=new AbortController().signal;
    let reserved=0;
    await withVideoBatch([()=>createReadStream(file)],plan,route,signal,n=>{reserved+=n;return n===expected},async ([clip])=>{
      assert.equal(reserved,expected);
      const blocked=mock(signal,plan.sheets);
      await assert.rejects(reviewVideo(clip,{...blocked.options,reserve:videoAllowance(String(expected-1))}),{code:"budget"});
      assert.equal(blocked.sent.length,0);
      const run=mock(signal,plan.sheets);
      const reply=await reviewVideo(clip,run.options);
      const ev=JSON.parse(reply.evidence);
      const ids=clip.selection?.ids??Array.from({length:2700},(_,i)=>i+1);
      assert.equal(ids.length,ev.frameCount);
      assert.deepEqual(ev.frames.map(f=>f[0]),ids);
      assert.equal(run.charges,expected);assert.equal(run.pcm.length,windows);
      assert.equal(clip.selection?.sourceCount??clip.frameCount,2700);
      assert.ok(run.labels.every(([id,time],i)=>ids[i]===id&&Math.abs(time-(id-1)/30)<1e-6));
      assert.ok(Buffer.concat(run.pcm).equals(ref));
      assert.equal(ev.audio.length,6);assert.equal(ev.audio.at(-1).to,90);
      if(mode==="detail") {
        assert.deepEqual(ev.details.map(d=>[d.frame,d.view]),[[1351,"whole"],[1351,"top"]]);
        assert.equal(run.reports.at(-1).detail,2);
      }
      if(mode==="overview"||mode==="detail")assert.ok(270<=ids.length&&ids.length<=288);
      else assert.equal(ids.length,2700);
      t.diagnostic(JSON.stringify({mode,selected:ids.length,grids:clip.sheets.length,
        calls:run.charges,audio:windows,details:ev.details?.length??0,samples:ref.length/2}));
    });
  }
});

test("two videos are reserved once before any observation and abort removes media",real,async t=>{
  const file=fixture(t);
  ff(["-f","lavfi","-i","color=c=black:s=128x72:r=10:d=1","-c:v","mpeg4",file]);
  const inputs=[()=>createReadStream(file),()=>createReadStream(file)];
  const plan=videoPlan("overview");
  let calls=0,reservations=0,stale;
  const controller=new AbortController();
  await assert.rejects(withVideoBatch(inputs,plan,route,controller.signal,n=>{
    reservations++;assert.equal(n,2);return false;
  },async()=>{calls++}),{code:"budget"});
  assert.equal(calls,0);assert.equal(reservations,1);
  await assert.rejects(withVideoBatch(inputs,plan,route,controller.signal,videoAllowance("2"),async clips=>{
    stale=clips[1].sheets[0].jpeg;
    const run=mock(controller.signal,plan.sheets);
    run.options.record=()=>{calls++;controller.abort()};
    for (const clip of clips)await reviewVideo(clip,run.options);
  }),{name:"AbortError"});
  assert.equal(calls,1);await assert.rejects(stale,/ENOENT/);
});

test("real VFR, flashed frames, portrait, selected detail image and exact PTS",real,async t=>{
  const file=fixture(t), signal=new AbortController().signal;
  ff(["-f","lavfi","-i","color=c=black:s=144x256:r=30:d=3",
    "-vf","drawbox=w=iw:h=ih:c=white:t=fill:enable='eq(n,7)+eq(n,11)+eq(n,82)',select='not(between(n,20,23))'",
    "-fps_mode","passthrough","-c:v","mpeg4",file]);
  await withDecodedVideo(createReadStream(file),signal,async clip=>{
    const ids=clip.selection.ids;
    assert.equal(clip.selection.sourceCount,86);
    for(const id of [1,8,12,79,86]) assert.ok(ids.includes(id));
    const times=clip.sheets.flatMap(s=>s.times);
    for(const [i,id] of ids.entries())assert.ok(Math.abs(times[i]-(id>20?id+3:id-1)/30)<1e-6);
    assert.equal(clip.details[0].frame,8);
    const gray=ff(["-i","pipe:0","-vf","scale=1:1","-pix_fmt","gray","-f","rawvideo","pipe:1"],
      {input:Buffer.from(await clip.details[1].jpeg(),"base64")});
    assert.ok(gray[0]>220);assert.equal(observationCount(clip,3),3);
  },videoPlan("detail",0.24,"right"));
  await assert.rejects(withDecodedVideo(createReadStream(file),signal,async()=>assert.fail(),videoPlan("detail",4)),{code:"invalid"});
});

test("full groups trade only repeated anchors for brief changes in the same second",()=>{
  for (const seconds of [15,16,17,31,32,33]) {
    const pts=Array.from({length:seconds*30},(_,i)=>10+i/30);
    const mean=pts.map(()=>0), local=pts.map(()=>0), hashes=pts.map(()=>"still");
    for (let i=0;i<pts.length;i+=30) {
      mean[i+4]=mean[i+5]=local[i+4]=local[i+5]=180;
      hashes[i+4]="flash";
      local[i+19]=local[i+23]=24;
      hashes.fill("overlay",i+19,i+23);
    }
    const original=selectFrames(pts,mean,local);
    const selected=selectFrames(pts,mean,local,hashes);
    assert.deepEqual(selected,selectFrames(pts,mean,local,hashes));
    assert.equal(selected.indexes[0],0);
    assert.equal(selected.indexes.at(-1),pts.length-1);
    assert.ok(selected.indexes.every((n,i,a)=>!i||a[i-1]<n));
    for (const size of [16,48])
      assert.equal(Math.ceil(selected.indexes.length/size),Math.ceil(original.indexes.length/size));
    for (let i=0;i<pts.length;i+=30) assert.ok(selected.indexes.includes(i+4));
    assert.ok(selected.indexes.filter(i=>i%30===19).length>=seconds-1);
    assert.deepEqual(selectFrames(pts,mean,local,pts.map(String)),original);
    assert.throws(()=>selectFrames(pts,mean,local,[]),/manifest/);
  }
});

test("overlay selection respects PTS, existing coverage and the original grid ceiling",()=>{
  const pts=Array.from({length:30},(_,i)=>i/30);
  const mean=pts.map(()=>0), local=pts.map(()=>0), hashes=pts.map(()=>"background");
  mean[4]=mean[5]=80;
  local[8]=local[10]=22;
  hashes.fill("popup",8,10);
  assert.deepEqual(selectFrames(pts,mean,local,hashes).indexes,[0,4,8,29]);
  const gap=pts.map((t,i)=>i>=10?t+0.2:t);
  assert.ok(!selectFrames(gap,mean,local,hashes).indexes.includes(8));
  const more=Array.from({length:60},(_,i)=>i/30);
  const values=more.map(()=>0), region=more.map(()=>0), background=more.map(()=>"still");
  values[4]=values[5]=80;
  region[13]=region[17]=22;
  background.fill("popup",13,17);
  const covered=selectFrames(more,values,region,background);
  assert.ok(covered.indexes.includes(15));
  assert.ok(!covered.indexes.includes(13));
  const five=Array.from({length:150},(_,i)=>i/30);
  const quiet=five.map(()=>0), patch=five.map(()=>0), ids=five.map(()=>"still");
  for(let i=0;i<150;i+=30){
    patch[i+2]=60;
    patch[i+6]=patch[i+8]=30;
    ids.fill("popup",i+6,i+8);
  }
  const picked=selectFrames(five,quiet,patch,ids);
  assert.equal(picked.indexes.length,16);
  assert.equal(picked.overflow,0);
});

test("real full 48-frame request retains small overlays in both sampled modes",real,async t=>{
  const file=fixture(t);
  ff(["-f","lavfi","-i","color=c=black:s=480x270:r=30:d=16",
    "-vf","drawbox=w=iw:h=ih:c=white:t=fill:enable='eq(mod(n,30),4)',"+
      "drawbox=x=36:y=32:w=28:h=24:c=white:t=fill:enable='between(mod(n,30),19,22)'",
    "-c:v","mpeg4","-q:v","2",file]);
  for (const mode of ["overview","detail"]) {
    const plan=mode==="detail"?videoPlan(mode,1.66,"left"):videoPlan(mode);
    const signal=new AbortController().signal;
    await withDecodedVideo(createReadStream(file),signal,async clip=>{
      const ids=clip.selection.ids;
      assert.equal(ids.length,48);
      assert.equal(ids[0],1);assert.equal(ids.at(-1),480);
      assert.equal(clip.sheets.length,3);
      assert.equal(ids.filter(n=>n%30===5).length,16);
      assert.ok(ids.filter(n=>n%30===20).length>=15);
      const run=mock(signal,plan.sheets);
      await reviewVideo(clip,run.options);
      assert.deepEqual(run.labels.map(([id])=>id),ids);
      assert.equal(run.charges,mode==="detail"?3:1);
      if (mode==="detail")assert.deepEqual(clip.details.map(d=>d.frame),[50,50]);
    },plan);
  }
});
