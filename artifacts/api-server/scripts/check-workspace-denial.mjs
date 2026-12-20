// SPDX-License-Identifier: AGPL-3.0-only
import {build} from "esbuild";
import assert from "node:assert/strict";
const {outputFiles} = await build({
  stdin:{contents:['workspace-tools','mcp-images','tool-selection','tool-batch'].map(m=>'export * from "./src/lib/'+m+'";').join('\n'),resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'cjs',write:false,
  plugins:[{name:'mock-images',setup(b){
    b.onResolve({filter:/image-storage$/},()=>({path:'test',namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const bildschirmfotoErlaubt=()=>false, merkeBild=()=>{throw Error("unexpected image")};'}));
  }}]
});
const out={}; const {createRequire}=await import('node:module');
new Function('module','require',outputFiles[0].text)(out,createRequire(import.meta.url));
const {workspaceSchema,mcpOutput,werkzeugeNachFehler,mergeDiscoveredTools,gesperrteWerkzeugNamen,validateToolCall}=out.exports;
process.env.LUKAS_ISOLATED_WORKSPACE="workspace";
const spec=[{type:"function",function:{name:"mcp_call",...workspaceSchema,description:workspaceSchema.description+" Policy."}}];
const cmd=(tool,fields)=>({name:"mcp_call",arguments:JSON.stringify({server:"workspace",tool,args:fields})});
const check=(tools,call)=>validateToolCall(call,tools);
const valid=cmd("exec",{command:"pwd"});
const error=(op,txt)=>{
  try{mcpOutput({isError:true,content:[{type:"text",text:txt}]},'http://127.0.0.1',op)}catch(e){return e}
  throw Error('expected failure');
};
for(const text of ['Status: 403','HTTP 401 Unauthorized']){
 const cause=error("exec","[exit 1]\n"+text);
 const narrow=werkzeugeNachFehler(spec,"mcp_call",cause);
 assert.equal(narrow.length,1);
 assert.match(narrow[0].function.description,/Policy\./);
 const again=mergeDiscoveredTools(narrow,spec,gesperrteWerkzeugNamen("mcp_call",cause));
 for(const list of [narrow,again]) {
   for(const op of ["exec","mcp__workspace__exec","mcp__other__exec"])
     assert(check(list,cmd(op,{command:"pwd"})).error);
   for(const op of ['read_file','view_image','write_file','mcp__workspace__read_file'])
     assert(check(list,cmd(op,{path:'local',...(op==='write_file'?{content:'summary'}:{})})).input);
 }
 assert(check(spec,valid).input);
 for(const e of [new Error(text),Object.assign(new Error(text),{status:403}),error('exec',text),error('read_file','[exit 1]\n'+text),Object.assign(cause,{status:401})])
    assert.equal(werkzeugeNachFehler(spec,'mcp_call',e).length,0);
}
assert(check(werkzeugeNachFehler(spec,"mcp_call",error("exec","[exit 1]\n403 rows")),valid).input);
delete process.env.LUKAS_ISOLATED_WORKSPACE;
assert.equal(werkzeugeNachFehler(spec,"mcp_call",error("exec","[exit 1]\nHTTP 403")).length,0);
console.log("PASS isolated command denial, independent file operations, transport denial, aliases, policy, rediscovery, no cross-turn mutation");
