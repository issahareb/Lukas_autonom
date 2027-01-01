// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';

// Only the operator's viewer gets pixels. A challenge is a reason to pause.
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

const unavailable = {ok:false,dispatched:false};
export async function liveForm(state, input) {
  const page=state.page;
  if (!page || page.isClosed() || new URL(page.url()).origin!==state.formOrigin) return unavailable;
  if (input.phase==='finish') {
    // No page text or challenge response is sent back. A human handoff is
    // never a receipt. A positive result requires a new confirmation page.
    const receipt=state.applied && !await humanCheck(page) && !await page.locator('form:visible').count() &&
      await page.getByText(/(?:we (?:have )?received your (?:application|message|request)|your (?:application|message|request) (?:has been|was) (?:received|submitted|sent)|(?:bewerbung|nachricht|anfrage) (?:ist (?:bei uns )?eingegangen|wurde (?:erfolgreich )?(?:gesendet|übermittelt|eingereicht)))[.!]/iu).first().isVisible();
    return {ok:true,receipt:Boolean(receipt)};
  }
  if (state.applied) return unavailable;
  // Handback alone is no proof. Do not interact with an unresolved challenge.
  if (await humanCheck(page)) return {ok:true,help:'captcha'};
  if (input.phase==='open') await page.locator('form:visible').first().waitFor({timeout:2000}).catch(()=>{});
  if (input.phase==='open' && await humanCheck(page)) return {ok:true,help:'captcha'};
  const forms=page.locator('form:visible').filter({has:page.locator('textarea:visible,input[type=email]:visible,input[type=text]:visible,input:not([type]):visible')});
  if (await forms.count()!==1) return {ok:true,help:'navigate'};
  const form=await forms.elementHandle();
  if (!form) return unavailable;
  const meta=await form.evaluate(f=>({
    action:f.action,button:(f.querySelector('button[type=submit],input[type=submit],button:not([type])')?.innerText || '').slice(0,100),
    sensitive:!!f.querySelector('input[type=password],input[autocomplete^="cc-"],input[autocomplete="one-time-code"]')
  }));
  const dest=new URL(meta.action);
  if (dest.origin!==state.formOrigin || dest.username || dest.password || dest.search || dest.hash || meta.sensitive ||
      /purchase|checkout|pay(?:ment)?\b|kauf|bestell|bezahl|delete|lösch|subscribe|abonn|sign.?in|log.?in/i.test(dest.pathname+' '+meta.button)) return unavailable;
  const handles=await form.$$('input:not([type]):visible,input[type=text]:visible,input[type=email]:visible,input[type=tel]:visible,input[type=url]:visible,textarea:visible,select:visible');
  if (!handles.length || handles.length>24) return unavailable;
  const fields=[];
  for (const handle of handles) {
    const field=await handle.evaluate(e=>{
      const name=e.name || e.id, label=(e.labels?.[0]?.innerText || e.getAttribute('aria-label') || e.placeholder || name || '').trim();
      if (!name || !label || name.length>100 || label.length>200 || e.disabled || e.readOnly || e.multiple ||
          (e.value && !e.options) || /passwor|kennwort|one-time|otp|pin\b|cvv|cc-|iban|kreditkart|card.?num|secret|captcha|turnstile|challenge|token/i.test([label,name,e.autocomplete].join(' '))) return null;
      const options=e.options ? [...e.options].filter(o=>!o.disabled && o.value).map(o=>o.label) : undefined;
      if (options && (options.length>60 || options.some(x=>x.length>100))) return null;
      return {name,label,type:e.type,required:e.required,options};
    });
    if (!field || fields.some(f=>f.name===field.name)) return unavailable;
    fields.push(field);
  }
  const plan={action:dest.href,button:meta.button,fields};
  if (JSON.stringify(plan).length>12000) return unavailable;
  const revision=createHash('sha256').update(JSON.stringify([page.url(),plan])).digest('hex');
  if (input.phase!=='apply') return {ok:true,revision,plan};
  const values=input.values;
  if (revision!==input.revision || !Array.isArray(values) || fields.length!==values.length ||
      fields.some((f,i)=>typeof values[i]!=='string' || values[i].length>4000 ||
        (!values[i] && f.required) || (values[i] && f.options && !f.options.includes(values[i])))) return unavailable;

  // Explicit live entry only. JS may save values on input. Never click a
  // button, press Enter, manipulate hidden fields or infer delivery here.
  state.applied=true;
  const original=page.url();
  for (const [i,field] of fields.entries()) {
    if (!values[i]) continue;
    if (page.url()!==original || !await handles[i].evaluate((e,expected)=>e.isConnected &&
        (e.name||e.id)===expected.name && e.type===expected.type && e.form?.action===expected.action,
        {...field,action:dest.href})) return {ok:false,dispatched:true};
    if (field.options) await handles[i].selectOption({label:values[i]},{timeout:3000});
    else await handles[i].fill(values[i],{timeout:3000});
  }
  return {ok:true,dispatched:true};
}
