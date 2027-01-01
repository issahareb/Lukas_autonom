// SPDX-License-Identifier: AGPL-3.0-only
// Build-time upper bound. Only literal lazy imports inside the tool and route registries are eligible.
const routes = {
  development:"development", "website-analytics":"analytics", higgsfield:"media",trades:"trading",
  public:"publicChat","public-brain":"publicChat","media-export":"media",whatsapp:"whatsapp",
  proposals:"github",mcp:"mcp","phone-enquiries":"phone","browser-view":"browser",
  "google-research":"web", wallet:"wallet",push:"push",callbacks:"phone",
};
export function buildSelection(raw="all") {
  if(raw==="all") return;
  if(raw==="core") return new Set();
  const names=raw.split(",").map(k=>k.trim());
  if(names.some(k=>!/^([a-z][A-Za-z]*)$/.test(k) || ["core","all"].includes(k)) || new Set(names).size!==names.length)
    throw Error("Invalid LUKAS_BUILD_MODULES");
  return new Set(names);
}
export function omitImport(selected,importer,target){
  if(!selected) return false;
  const path=importer.replaceAll("\\","/");
  if(path.endsWith("/src/app.ts") && target==="./routes/whatsapp") return !selected.has("whatsapp");
  if((path.endsWith("/src/app.ts") && target==="./routes/phone") ||
     (path.endsWith("/src/routes/index.ts") && target==="./phone")) return !selected.has("sms") && !selected.has("phone");
  const group=path.endsWith("/src/lib/lukas-tools.ts") && target.startsWith("./handler-")
    ? target.slice("./handler-".length)
    : path.endsWith("/src/routes/index.ts") && target.startsWith("./") && Object.hasOwn(routes,target.slice(2))
    ? routes[target.slice(2)] : undefined;
  return !!group && !selected.has(group);
}
export function moduleBuild(raw){
  const selected=buildSelection(raw);
  return {name:"lukas-modules",setup(build){
    build.onResolve({filter:/^\.\//},args=>{
      if(args.kind==="dynamic-import" && omitImport(selected,args.importer,args.path))
        return {namespace:"omitted",path:args.path};
    });
    build.onLoad({filter:/.*/,namespace:"omitted"},()=>({
      contents:'export function handle(){throw Error("Module absent from build")} export default handle; export const developmentRoute=handle,phoneWebhookRouter=handle;'
    }));
  }};
}
