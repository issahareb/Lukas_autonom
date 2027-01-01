// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { unchanged, type Local } from "@workspace/lukas-core/agent/skill-mcp";
import { offline, quote } from "./computer";

export type Invocation = { name:string; args:Record<string,unknown>; definition:string };

// Every server gets its own immutable-by-the-work-user directory. No shell
// strings, entry points or package versions from a skill or a model.
function directory(r:Local) {
  if (!unchanged(r)) throw Error("Recipe changed");
  return "/opt/lukas/mcp/"+createHash("sha256").update(JSON.stringify(r)).digest("hex");
}

export function provision(r:Local) {
  const root=directory(r);
  const pkg=quote(r.pkg);
  const command=r.source==="pip"
    ? "/usr/bin/python3 -I -m pip install --isolated --no-input --disable-pip-version-check --only-binary :all: --target \"$tmp\" -- "+pkg
    : "npm install --global --prefix \"$tmp\" --ignore-scripts --no-audit --no-fund --userconfig /dev/null -- "+pkg;
  const script=[
    "set -eu", "umask 022", "cd /opt/lukas/mcp", "exec 9>.setup.lock", "flock -w 15 9",
    "if test -x "+root+"/bin/"+r.bin+"; then exit 0; fi",
    "tmp=$(mktemp -d /opt/lukas/mcp/staging.XXXXXXXX)", "trap 'rm -rf -- \"$tmp\"' EXIT",
    command, "test -x \"$tmp/bin/"+r.bin+"\"", "chmod 755 \"$tmp\"", "mv -T \"$tmp\" "+root
  ].join("\n");
  return "install -d -o setup -g setup -m 755 /opt/lukas/mcp && cd / && setpriv --reuid setup --regid setup --init-groups --no-new-privs env -i HOME=/home/setup LANG=C.UTF-8 PATH=/usr/local/bin:/usr/bin:/bin sh -c "+quote(script);
}

// The remote host only provides finite command invocations. Each invocation
// speaks newline-delimited MCP to one child, using a fresh session. The
// namespace is offline, has no provider credentials and dies with the command.
const bridge = String.raw`import json,sys,os,subprocess
root,entry=sys.argv[1:3]
request=json.load(sys.stdin)
if not os.path.isfile(root+"/bin/"+entry):
    print('{"missing":true}')
    sys.exit(0)
env={"PATH":"/usr/local/bin:/usr/bin:/bin","LANG":"C.UTF-8","PYTHONPATH":root,"PYTHONDONTWRITEBYTECODE":"1","HOME":"/home/lukas"}
p=subprocess.Popen([root+"/bin/"+entry],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=env)
def send(obj):
    p.stdin.write((json.dumps(dict(obj,jsonrpc="2.0"))+"\n").encode())
    p.stdin.flush()
def rpc(i,method,params):
    send({"id":i,"method":method,"params":params})
    for _ in range(32):
        line=p.stdout.readline(262145)
        if not line.endswith(b"\n") or len(line)>262144: raise ValueError()
        msg=json.loads(line)
        if msg.get("jsonrpc")!="2.0": raise ValueError()
        if "method" in msg:
            if "id" in msg: send({"id":msg["id"],"error":{"code":-32601,"message":"Unsupported"}})
            continue
        if msg.get("id")!=i or "error" in msg: raise ValueError()
        return msg["result"]
    raise ValueError()
try:
    hello=rpc(1,"initialize",{"protocolVersion":"2025-06-18","clientInfo":{"name":"lukas","version":"1"},"capabilities":{}})
    if hello.get("protocolVersion") not in ("2024-11-05","2025-03-26","2025-06-18","2025-11-25") or "tools" not in hello["capabilities"]: raise ValueError()
    send({"method":"notifications/initialized"})
    tools=[]
    params={}
    for i in range(2,10):
        page=rpc(i,"tools/list",params)
        tools.extend(page["tools"])
        if len(tools)>256: raise ValueError()
        if "nextCursor" not in page: break
        params={"cursor":page["nextCursor"]}
    else: raise ValueError()
    if len(set(t["name"] for t in tools))!=len(tools): raise ValueError()
    def definition(t):
        import hashlib
        return hashlib.sha256(json.dumps(t,sort_keys=True).encode()).hexdigest()
    permitted=[t for t in tools if t["name"] in request["read"] and t.get("annotations",{}).get("readOnlyHint") is not False]
    call=request.get("call")
    if call is None:
        print(json.dumps({"tools":[{"name":t["name"],"inputSchema":t["inputSchema"],"definition":definition(t)} for t in permitted]}))
    else:
        tool=next(t for t in permitted if t["name"]==call["name"] and definition(t)==call["definition"])
        result=rpc(10,"tools/call",{"name":tool["name"],"arguments":call["args"]})
        if result.get("isError"): raise ValueError()
        print(json.dumps({"text":"\n".join(x["text"] for x in result["content"] if x.get("type")=="text")[:6000]}))
finally:
    p.kill()
    p.wait()
`;

export function exchange(r:Local,call?:Invocation) {
  const command="/usr/bin/python3 -I -S -c "+quote(bridge)+" "+quote(directory(r))+" "+quote(r.bin);
  return {command:offline(command,15),stdin:Buffer.from(JSON.stringify({read:r.read,call}))};
}
