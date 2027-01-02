// SPDX-License-Identifier: Apache-2.0
const screens=new Set(["home","chat","goals","jobs","inbox","memory","skills","lukas","settings","tools","history","plans","brain","voice","suggestions","models","workspace","mail","appearance","diagnostics","operatorPanel","comparison","files","invites","provider","phone","studio","code","agents","plugins","wallet","numbers","knowledge","search","report","browser","feedbackInbox"]);
const actions=new Set(["navigate","newChat","openChat","send","stop","followup","upload","removeFile","chooseModel","modelChanged","voice","tools","history","suggestions","work","approval","rating","colour","reset","comparison","job","retry","attach","deleteChat","share","plans"]);
// Context is always optional. Never accept a raw view title, URL, stack or chat payload.
export function appFeedback(value:unknown){
  if(!value || typeof value!=="object" || Array.isArray(value))return;
  const {request,body,screen="",action="",build=""}=value as Record<string,unknown>;
  if(typeof request!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(request))return;
  if(typeof body!=="string" || !body.trim() || body.includes("\0") || [...body].length>12000)return;
  if(typeof screen!=="string"||screen&&!screens.has(screen)||typeof action!=="string"||action&&(!screen||!actions.has(action)))return;
  if(typeof build!=="string"||!/^([0-9.]{1,32})?$/.test(build))return;
  return {request,body,screen,action,build};
}
