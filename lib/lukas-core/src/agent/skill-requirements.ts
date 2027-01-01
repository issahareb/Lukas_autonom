// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0

/** A requirement is data, never a command, a credential or an authorization. */
const tool = /^[a-zA-Z][a-zA-Z0-9_.-]{0,100}$/;
const patterns = {
  pip: /^[a-z0-9][a-z0-9._-]*(?:\[[a-z0-9,._-]+\])?(?:==[a-z0-9.]+)?$/i,
  npm: /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-z0-9.^~-]+)?$/i,
  apt: /^[a-z0-9][a-z0-9+.-]+$/,
  bin: /^[a-zA-Z0-9][a-zA-Z0-9_.+-]*$/,
};
export type Requirement = { source: keyof typeof patterns; name: string };
export function requirement(key: string): Requirement | undefined {
  const [source,name,...rest] = key.split(":");
  if (!source || !name || rest.length || name.length>80 || !Object.hasOwn(patterns,source)) return;
  const kind = source as Requirement["source"];
  return patterns[kind].test(name) ? { source: kind, name } : undefined;
}

export function requirements(text: string, trace: string[] = [], remembered: string[] = []) {
  const tools = new Set<string>(), packages = new Set<string>(), servers = new Set<string>();
  let incomplete = text.length > 32000;
  function server(value:string) {
    if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value) && !value.includes("__")) servers.add(value.toLowerCase());
    else incomplete = true;
  }
  function collect(key: string) {
    if (requirement(key)) packages.add(key);
    else if (key.startsWith("mcp:")) server(key.slice(4));
    else if (tool.test(key.replace(/^tool:/,""))) {
      const name = key.replace(/^tool:/,"");
      const match = /^mcp__(.+?)__(.+)$/.exec(name);
      if (match) {
        server(match[1]!);
        tools.add("mcp__"+match[1]!.toLowerCase()+"__"+match[2]);
      } else tools.add(name);
    }
    else incomplete = true;
  }
  for (const key of remembered) collect(key);
  for (const event of trace) if (event.startsWith("✓ ")) collect(event.slice(2));
  for (const line of text.slice(0,32000).split(/\r?\n/)) {
    const declared = /^\s*(?:[-*]\s+)?mcp(?:[- ]servers?)?\s*:\s*([a-z0-9][a-z0-9_-]*(?:\s*,\s*[a-z0-9][a-z0-9_-]*)*)\s*$/i.exec(line);
    if (declared) for (const id of declared[1]!.split(/\s*,\s*/)) server(id);
    const list = /^\s*(?:[-*]\s+)?(?:requires|tools|dependencies|benötigt|werkzeuge|abhängigkeiten)\s*:\s*(.*)$/i.exec(line);
    if (list) for (const token of list[1]!.split(/[,\s]+/)) if (token) collect(token);
    for (const m of line.matchAll(/(?:^|[\s("'•\x60])((?:(?:tool|pip|apt|npm|bin|mcp):[^\s,;"')\x60]+)|(?:mcp__|computer_)[a-zA-Z0-9_.-]+|[a-z][a-z0-9]+_[a-z0-9_]+)(?=$|[\s,;()."'\x60])/g))
      collect(m[1]!.replace(/\.$/,""));
    const command = /^\s*(?:[-*]\s+)?(?:python3? -m )?(pip3?|npm|apt(?:-get)?) install\s+(.+)$/i.exec(line);
    if (command) for (const word of command[2]!.split(/\s+/)) {
      if (!word.startsWith("-")) collect(command[1]!.toLowerCase().replace(/3$|-get$/,"")+":"+word);
      else incomplete = true;
    }
  }
  for (const match of text.slice(0,32000).matchAll(/\b([A-Za-z0-9][A-Za-z0-9_-]{1,60})[- ]MCP(?:[- ]Server)?\b/gi)) {
    if (!/^(?:ein|the|der|a|an|den|mit|via|use|using|für|for|and|und|dem|des)$/i.test(match[1]!))
      server(match[1]!);
  }
  const cap = (items:Set<string>, max:number) => {
    if (items.size>max) incomplete = true;
    return [...items].slice(0,max);
  };
  return { tools:cap(tools,32), packages:cap(packages,15), servers:cap(servers,8), incomplete };
}

export function inspectTools(needs: ReturnType<typeof requirements>, available: string[]) {
  const have = new Set(available);
  const matches = needs.servers.map(server => ({
    server, tools: available.filter(n => n.startsWith("mcp__"+server+"__")).slice(0,8),
  }));
  return {
    available: needs.tools.filter(n=>have.has(n)),
    missing: needs.tools.filter(n=>!have.has(n)),
    connectors: matches, dependencies: needs.packages, incomplete: needs.incomplete,
    undeclared: !needs.tools.length && !needs.servers.length && !needs.packages.length,
  };
}

// Read package metadata only. Never invoke a program, import a module or run
// an installation command provided by a skill. All output is positional.
export function inventoryCommand(keys:string[], cloud:boolean) {
  if (!keys.length || keys.length>15) return;
  const lines: string[] = [];
  for (const key of keys) {
    const r = requirement(key);
    if (!r) return;
    let probe: string;
    if (r.source==="bin") probe = "type -P -- '"+r.name+"'";
    else if (r.source==="apt") probe = "dpkg-query -W -f='${db:Status-Status}' -- '"+r.name+"' | grep -qx installed";
    else if (r.source==="pip") {
      // Distribution metadata alone cannot verify that optional extras were installed.
      if (r.name.includes("[")) { lines.push("echo unknown"); continue; }
      const [pkg,version] = r.name.split("==");
      const check = "import importlib.metadata as m,sys,sysconfig;sys.path.extend([sysconfig.get_path(\"purelib\"),sysconfig.get_path(\"platlib\")]);"+
        (cloud?"sys.path[:0]=[\"/opt/lukas/py\",\"/usr/lib/python3/dist-packages\"];":"")+
        "v=m.version(sys.argv[1]);sys.exit(bool(sys.argv[2]) and v!=sys.argv[2])";
      probe = "python3 -I -S -c '"+check+"' '"+pkg+"' '"+(version??"")+"'";
    } else {
      const at = r.name.lastIndexOf("@"), pkg=at>0?r.name.slice(0,at):r.name;
      const version=at>0?r.name.slice(at+1):"";
      if (version && !/^\d+\.\d+\.\d+$/.test(version)) { lines.push("echo unknown"); continue; }
      const root=cloud?"/opt/lukas/node/lib/node_modules":"$(npm root --global)";
      probe = "node -e 'const p=JSON.parse(require(\"fs\").readFileSync(process.argv[1],\"utf8\"));process.exit(p.name===process.argv[2]&&(!process.argv[3]||p.version===process.argv[3])?0:1)' \""+
        root+"/"+pkg+"/package.json\" '"+pkg+"' '"+version+"'";
    }
    const manager = {bin:"type",pip:"python3",npm:"node",apt:"dpkg-query"}[r.source];
    lines.push("if ! command -v "+manager+" >/dev/null; then echo unknown; elif ( "+probe+" ) >/dev/null 2>&1; then echo present; else echo missing; fi");
  }
  return lines.join("\n");
}

export function inventory(keys:string[], raw:string) {
  const lines = raw.trim().split(/\r?\n/);
  const valid = lines.length===keys.length && lines.every(v=>/^(present|missing|unknown)$/.test(v));
  return keys.map((key,i)=>({key,state:valid?lines[i]!:"unknown"}));
}
