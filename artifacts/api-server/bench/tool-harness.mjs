// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readLocalizedSource } from "../scripts/localized-source.mjs";
import { build } from 'esbuild';
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Extract declarations from the actual files, rather than copying tool schemas
// or implementing a second request serializer just for the benchmark.
function declaration(source, name) {
  const ast=ts.createSourceFile('source.ts',source,ts.ScriptTarget.Latest,true);
  for(const node of ast.statements){
    if(ts.isFunctionDeclaration(node)&&node.name?.text===name) return node.getText(ast);
    if(ts.isVariableStatement(node)) for(const d of node.declarationList.declarations)
      if(d.name.getText(ast)===name) return `export const ${name} = ${d.initializer.getText(ast)};`;
  }
  throw new Error('Missing source declaration: '+name);
}
export async function toolHarness({baselineRef,live=false}={}) {
  const dir=mkdtempSync(resolve('.tool-harness-'));
  const pinned=baselineRef==='0f7e3a0'?JSON.parse(readFileSync('bench/baselines/tool-routing-0f7e3a0.json','utf8')):undefined;
  const fromRepo=path=>pinned?pinned.files[path]:baselineRef?execFileSync('git',['show',`${baselineRef}:artifacts/api-server/${path}`],{encoding:'utf8'}):readLocalizedSource(path);
  const dispatcher=fromRepo('src/lib/lukas-tools.ts');
  const toolsSource=dispatcher.includes("function mcpFindTool(") ? dispatcher :
    dispatcher+"\n"+fromRepo("src/lib/connector-discovery.ts");
  // Compare selection algorithms using one current schema catalogue. Prompt
  // edits must not invalidate the historical selector or skew byte savings.
  // Keep the pinned source intact for the baseline selection/loading logic.
  const schemaSource=readLocalizedSource('src/lib/lukas-tool-catalog.ts');
  const selection=fromRepo(baselineRef ? 'src/lib/werkzeug-auswahl.ts' : 'src/lib/tool-selection.ts');
  writeFileSync(join(dir,'selection.ts'),selection);
  // Read workspace, SMS and host policy dependencies from the selector's own revision.
  // Pinned historical versions may not contain the isolated workspace at all.
  const workspaceImports=[...toolsSource.matchAll(/^import .+ from ["']\.\/(?:workspace-(?:tools|safety|calendar)|host-command-policy|sms-status-question)["'];?/gm)]
    .map(match=>match[0]).join('\n');
  for(const name of ['workspace-tools','workspace-safety','workspace-calendar','host-command-policy','sms-status-question']) {
    if ((selection+workspaceImports).includes('./'+name))
      writeFileSync(join(dir,name+'.ts'),fromRepo('src/lib/'+name+'.ts'));
  }
  writeFileSync(join(dir,'task-requirements.ts'),readLocalizedSource('src/lib/task-requirements.ts'));
  const external=join(dir,'external.mjs');
  writeFileSync(external,`
    ${live?`import {openai as provider} from ${JSON.stringify(resolve('../../lib/integrations-openai-ai/src/client.ts'))};`:''}
    export const logger={info(){},warn(){},error(){},debug(){}};
    export const db={}; export const approvals={};
    export const isIsolatedBackend=()=>true; export const isLinkFromEmail=()=>false;
    export const hasActiveJob=()=>true; export const withUsageJob=(_q,_id,fn)=>fn();
    export const recordProviderReceipt=()=>{}; export const hasCallMeasurement=()=>true; export const bookSingleReceipt=()=>{};
    export const measureModelCall=(_input,_phase,fn)=>fn(); export const recordCallUsage=()=>{}; export const recordToolSchema=()=>{};
    export const recordDailyUsage=async()=>{};
    export const openai={responses:{create:async(request,opts)=>{
      globalThis.__toolBenchRequests??=[];globalThis.__toolBenchRequests.push(request);
      ${live?'return provider.responses.create(request,opts);':`return {output:[],output_text:'offline',status:'completed'};`}
    }}};
  `);
  const entry=join(dir,'entry.ts');
  writeFileSync(entry,`
    ${workspaceImports}
    import {inputOnlyDraft} from "./task-requirements";
    import {waehleWerkzeuge} from './selection';
    import * as auswahl from './selection';
    // Older baselines predate the stable tool set.
    const stabilerWerkzeugsatz=(auswahl as any).stabilerWerkzeugsatz??((_k:unknown,g:string[])=>g);
    import {policyHinweis,setMcpRiskTiers} from '../src/lib/policy';
    import {moduleEnabled,toolEnabled} from '../src/lib/modules';
    import {nimbleEnabled} from '@workspace/lukas-core/research/nimble-config';
    import {SEARCH_PURPOSES} from '../src/lib/search-choice';
    import {profileBlocks} from '../src/lib/sensitive-profile';
    import {ordneMcpWerkzeuge} from '../src/lib/mcp-selection';
    const chooseTools=waehleWerkzeuge, stableToolSet=stabilerWerkzeugsatz, policyHint=policyHinweis;
    const MCP_TOOL_PREFIX='mcp__'; const MCP_TOOLS_PER_SERVER=18;
    const activeServers=async()=>globalThis.__toolBenchServers??[];
    const logger={info(){},warn(){}};
    ${['catalog','LUKAS_TOOLS','sanitizeToolSchema',toolsSource.includes('function withPolicyHint(')?'withPolicyHint':'mitPolicyHinweis','allLukasTools','mcpFindTool'].map(n=>declaration(['catalog','LUKAS_TOOLS'].includes(n)?schemaSource:toolsSource,n)).join('\n')}
    export {waehleWerkzeuge};
    export {riskFor} from '../src/lib/policy';
    export * from '../src/lib/ai/model-client';
    export * from '../src/lib/ai/model-router';
    export * from '../src/lib/tool-batch';
  `);
  const outfile=join(dir,'harness.mjs');
  await build({entryPoints:[entry],outfile,bundle:true,format:'esm',platform:'node',packages:'external',logLevel:'silent',
    alias:{'@workspace/db':external,"@workspace/integrations-openai-ai/fetch": new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, '@workspace/integrations-openai-ai':external},plugins:[{name:'isolated-external-systems',setup(b){
      b.onResolve({filter:/(^|\/)(logger|code-sandbox|email|usage-job|daily-budget)$/},()=>({path:external}));
    }}]});
  return {dir,api:await import(pathToFileURL(outfile))};
}
