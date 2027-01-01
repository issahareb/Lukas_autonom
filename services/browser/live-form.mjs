// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';

// Pause only for the page's own automatic transition.
// Never interact with challenge frames or read their response fields.
export async function humanCheck(page) {
  const challenge = page.locator([
    'iframe[src*="challenges.cloudflare.com"]','iframe[src*="/recaptcha/"]',
    'iframe[src*="hcaptcha.com"]','iframe[src*="arkoselabs.com"]',
    '.cf-turnstile','.g-recaptcha','.h-captcha','#challenge-running','#challenge-stage',
  ].map(selector=>selector+':visible').join(','));
  if (await challenge.count()) return true;
  return /just a moment|checking your browser|verify (?:that )?you are human|sicherheitsüberprüfung|einen moment bitte/i
    .test(await page.title());
}

export async function verificationPending(page) {
  // Bounded, passive wait in the same document. No reload or interaction.
  for (let i=0; i<8; i++) {
    if (!await humanCheck(page)) return false;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  return humanCheck(page);
}

const blocked = dispatched => ({ok:false,blocked:'verification',dispatched});
const unavailable = {ok:false,dispatched:false};
export async function liveForm(state, input, navigate) {
  const page=state.page;
  if (!page || page.isClosed() || new URL(page.url()).origin!==state.formOrigin) return unavailable;
  const submit=input.phase==='submit';
  if (state.submitted || submit!==!!state.applied || (submit && !state.ready)) return unavailable;
  if (input.phase==='open') await page.locator('form:visible').first().waitFor({timeout:2000}).catch(()=>{});
  if (await verificationPending(page)) return blocked(false);
  if (new URL(page.url()).origin!==state.formOrigin) return unavailable;
  const forms=page.locator('form:visible').filter({has:page.locator('textarea:visible,input[type=email]:visible,input[type=text]:visible,input:not([type]):visible')});
  // Follow at most one explicit same-site form link. Never click an
  // arbitrary CTA, execute a link handler, or infer a destination.
  if (input.phase==='open' && !await forms.count()) {
    const links=page.locator('a[href]:visible').filter({hasText:/^\s*(?:become a partner|apply now|open (?:application )?form|partner werden|jetzt bewerben|formular öffnen)\s*$/iu});
    if (await links.count()!==1) return unavailable;
    const url=new URL(await links.evaluate(a=>a.href));
    if (url.origin!==state.formOrigin || url.username || url.password || url.search || url.hash ||
        url.href===page.url() || !/\/(?:apply|application|partner[s]?|form|bewerbung|formular)(?:\/|$)/i.test(url.pathname) ||
        /delete|logout|remove|confirm|activate|cancel|pay|checkout|subscribe|abmeld|kündig/i.test(url.pathname)) return unavailable;
    if (await humanCheck(page)) return blocked(false);
    const status=await navigate(page,url.href);
    await forms.first().waitFor({timeout:2000}).catch(()=>{});
    if (await verificationPending(page)) return blocked(false);
    if (!status || status>=400 || page.url()!==url.href) return unavailable;
  }
  if (await forms.count()!==1) return unavailable;
  const form=await forms.elementHandle();
  if (!form) return unavailable;
  const buttons=await form.$$('button[type=submit],input[type=submit],button:not([type])');
  if (buttons.length!==1 || !await buttons[0].isVisible()) return unavailable;
  const [button]=buttons;
  const meta=await form.evaluate((f,b)=>({
    action:f.action,button:(b.innerText || b.value || '').trim(),method:f.method,
    sensitive:b.form!==f || b.name || b.formNoValidate || f.noValidate ||
      ['formaction','formmethod','formtarget','formenctype'].some(a=>b.hasAttribute(a)) ||
      (f.target && f.target!=='_self') || !!f.querySelector('input[type=password],input[type=file],input[autocomplete^="cc-"],input[autocomplete="one-time-code"]') ||
      [...f.elements].some(e=>!f.contains(e) || e.form!==f ||
        (!e.disabled && !['text','email','tel','url','textarea','select-one','hidden','submit','fieldset'].includes(e.type)))
  }),button);
  if (!meta.button || meta.button.length>100 || meta.method!=='post') return unavailable;
  const dest=new URL(meta.action);
  if (dest.origin!==state.formOrigin || dest.username || dest.password || dest.search || dest.hash || meta.sensitive ||
      /register|create.account|sign.?up|donate|donation|contract|vertrag|purchase|checkout|pay(?:ment)?\b|kauf|bestell|bezahl|delete|lösch|subscribe|abonn|sign.?in|log.?in/i.test(dest.pathname+' '+meta.button)) return unavailable;
  const handles=await form.$$('input:not([type]):visible,input[type=text]:visible,input[type=email]:visible,input[type=tel]:visible,input[type=url]:visible,textarea:visible,select:visible');
  if (!handles.length || handles.length>24) return unavailable;
  const fields=[];
  for (const handle of handles) {
    const field=await handle.evaluate((e,submitting)=>{
      const name=e.name || e.id, label=(e.labels?.[0]?.innerText || e.getAttribute('aria-label') || e.placeholder || name || '').trim();
      if (!name || !label || name.length>100 || label.length>200 || e.disabled || e.readOnly || e.multiple ||
          (!submitting && e.value && !e.options) || /passwor|kennwort|one-time|otp|pin\b|cvv|cc-|iban|kreditkart|card.?num|secret|captcha|turnstile|challenge|token/i.test([label,name,e.autocomplete].join(' '))) return null;
      const options=e.options ? [...e.options].filter(o=>!o.disabled && o.value).map(o=>o.label) : undefined;
      if (options && (new Set(options).size!==options.length || options.length>60 || options.some(x=>x.length>100))) return null;
      return {name,label,type:e.type,required:e.required,options};
    },submit);
    if (!field || fields.some(f=>f.name===field.name)) return unavailable;
    fields.push(field);
  }
  const source=new URL(page.url());
  if (source.origin!==state.formOrigin || source.search || source.hash || source.username || source.password) return unavailable;
  const plan={source:source.href,action:dest.href,button:meta.button,method:meta.method,fields};
  if (JSON.stringify(plan).length>12000) return unavailable;
  const revision=createHash('sha256').update(JSON.stringify([page.url(),plan])).digest('hex');
  if (input.phase==='open') return {ok:true,revision,plan};
  const values=input.values;
  if (revision!==input.revision || !Array.isArray(values) || fields.length!==values.length ||
      fields.some((f,i)=>typeof values[i]!=='string' || values[i].length>4000 ||
        (!values[i] && f.required) || (values[i] && f.options && !f.options.includes(values[i])))) return unavailable;

  const matches=()=>form.evaluate((f,{button,handles,values,action,label})=>
    f.isConnected && f.action===action && button.form===f && !button.disabled &&
    (button.innerText || button.value || '').trim()===label &&
    handles.every((e,i)=>e.form===f && !e.disabled && !e.readOnly &&
      (e.options ? (e.value ? e.selectedOptions[0]?.label : '') : e.value)===values[i]),
    {button,handles,values,action:dest.href,label:meta.button});
  if (submit) {
    // Only the original form and submitter may consume this one-shot grant.
    if (meta.method!=='post' || state.ready.revision!==revision ||
        !await form.evaluate((f,original)=>f===original,state.ready.form) ||
        !await button.evaluate((b,original)=>b===original,state.ready.button) ||
        !await matches() || !await form.evaluate(f=>f.matches(':valid'))) return unavailable;
    const confirmation=page.getByText(/(?:we (?:have )?received your (?:application|message|request)|your (?:application|message|request) (?:has been|was) (?:received|submitted|sent)|(?:bewerbung|nachricht|anfrage) (?:ist (?:bei uns )?eingegangen|wurde (?:erfolgreich )?(?:gesendet|übermittelt|eingereicht)))[.!]/iu).first();
    if (await confirmation.isVisible()) return unavailable;
    if (await humanCheck(page)) return blocked(false);
    // Keep the grant scoped to a single POST to the reviewed URL even
    // when the page has its own click handlers. A redirect cannot replay it.
    let sent=false, accepted=false;
    await page.context().route('**/*',async route=>{
      const req=route.request();
      if (req.method()==='GET' && (!req.isNavigationRequest() || new URL(req.url()).origin===state.formOrigin))
        return route.fallback();
      if (!state.submitted || sent || req.method()!=='POST' || req.url()!==dest.href ||
          req.frame()!==page.mainFrame() || req.redirectedFrom()) return route.abort();
      sent=true;
      try {
        const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:12000});
        if (response.status()>=300 && response.status()<400) return await route.abort();
        accepted=response.ok();
        await route.fulfill({response});
      } catch { await route.abort().catch(()=>{}); }
    });
    if (await humanCheck(page)) return blocked(false);
    if (!await matches() || page.url()!==source.href) return unavailable;
    state.submitted=true;
    await button.click({timeout:3000});
    await confirmation.waitFor({state:'visible',timeout:6000}).catch(()=>{});
    if (await verificationPending(page)) return blocked(true);
    const receipt=accepted && new URL(page.url()).origin===state.formOrigin &&
      !await page.locator('form:visible').count() && await confirmation.isVisible();
    return {ok:receipt,receipt,dispatched:true};
  }

  // Site scripts may save input, so consume entry permission before typing.
  state.applied=true;
  const original=page.url();
  for (const [i,field] of fields.entries()) {
    if (!values[i]) continue;
    if (await humanCheck(page)) return blocked(true);
    if (page.url()!==original || !await handles[i].evaluate((e,expected)=>e.isConnected &&
        (e.name||e.id)===expected.name && e.type===expected.type && e.form?.action===expected.action,
        {...field,action:dest.href})) return {ok:false,dispatched:true};
    if (field.options) await handles[i].selectOption({label:values[i]},{timeout:3000});
    else await handles[i].fill(values[i],{timeout:3000});
  }
  if (await verificationPending(page)) return blocked(true);
  if (page.url()!==original || !await matches()) return {ok:false,dispatched:true};
  state.ready={form,button,revision};
  return {ok:true,dispatched:true,revision};
}
