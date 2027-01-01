// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { humanCheck } from './live-form.mjs';
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';

// Cloud form work never opens a personal profile. Page scripts, frames,
// subresources, redirects and automatic submissions cannot carry field values.
export async function cloudForm(launch, allowed, input, configure) {
  const { phase, url, revision, values } = input;
  const refused = { ok:false, dispatched:false };
  if (!['inspect','fill','submit'].includes(phase) || typeof url !== 'string' || url.length > 2000) return refused;
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.username || target.password || target.hash) return refused;
  await allowed(url);
  const browser = await chromium.launch(launch);
  let dispatched = false;
  try {
    const context = await browser.newContext({ proxy:launch.proxy, javaScriptEnabled:false, serviceWorkers:'block', acceptDownloads:false });
    await configure(context);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    let initial = true, permit = null;
    const deliver = async (route,timeout) => {
      try {
        const response = await route.fetch({maxRedirects:0,maxRetries:0,timeout});
        if (response.status()>=300 && response.status()<400) return await route.abort();
        await route.fulfill({response});
      } catch { await route.abort().catch(()=>{}); }
    };
    await context.route('**/*', async route => {
      const req = route.request();
      if (req.isNavigationRequest() && req.frame() === page.mainFrame() && !req.redirectedFrom()) {
        if (initial && req.url() === target.href && req.method() === 'GET') {
          initial = false;
          // Do not let a 307 redirect resend a body to a different address.
          return deliver(route,15000);
        }
        if (permit && req.url() === permit && req.method() === 'POST' && !dispatched) {
          dispatched = true;
          return deliver(route,20000);
        }
      }
      return route.abort();
    });
    const first = await page.goto(target.href, { waitUntil:'domcontentloaded', timeout:20000 });
    // A blocked static read must never trigger the dynamic-form fallback.
    const verification=async()=>await humanCheck(page) ||
      !!await page.locator('.cf-turnstile,.g-recaptcha,.h-captcha,iframe[src*="captcha"],iframe[src*="challenges.cloudflare.com"],script[src*="recaptcha"],script[src*="hcaptcha"],script[src*="challenges.cloudflare.com"]').count();
    if (await verification()) return {...refused,blocked:'verification'};
    if (!first?.ok() || page.url() !== target.href) return {ok:false};
    const plan = await page.evaluate(() => {
      const candidates = [...document.forms].filter(f => f.method === 'post');
      if (candidates.length !== 1) return null;
      const form = candidates[0], fields = [], buttons = [];
      if (form.hasAttribute('onsubmit') || document.querySelector('.cf-turnstile,.g-recaptcha,.h-captcha,iframe[src*="captcha"],iframe[src*="challenges.cloudflare.com"]')) return null;
      const names = new Set();
      for (const e of form.elements) {
        if (e.disabled || e.type === 'fieldset') continue;
        if (e.type === 'hidden' && /csrf|authenticity_token|nonce|requestverificationtoken/i.test(e.name)) continue;
        if (!e.getClientRects().length || getComputedStyle(e).visibility !== 'visible') return null;
        if (e.type === 'submit') {
          if (e.hasAttribute('formaction') || e.hasAttribute('formmethod') || e.hasAttribute('formtarget') || e.name) return null;
          buttons.push((e.innerText || e.value || '').trim());
          continue;
        }
        if (!['text','email','tel','url','textarea'].includes(e.type) || !e.name || names.has(e.name) || e.value || e.readOnly) return null;
        const label = (e.labels?.[0]?.innerText || e.getAttribute('aria-label') || e.placeholder || e.name).trim();
        if (label.length > 200 || e.name.length > 100 || /passwor|kennwort|one-time|otp|pin\b|cvv|cc-|iban|kreditkart|card.?num|secret|captcha|challenge|turnstile/i.test([label,e.name,e.autocomplete].join(' '))) return null;
        names.add(e.name);
        fields.push({name:e.name,label,type:e.type,required:e.required});
      }
      if (!fields.length || fields.length>24 || buttons.length!==1 || !buttons[0] || buttons[0].length>120 ||
          form.target && form.target!=='_self' || form.enctype!=='application/x-www-form-urlencoded') return null;
      return {action:form.action,button:buttons[0],fields};
    });
    if (!plan) return refused;
    const dest = new URL(plan.action);
    if (dest.origin!==target.origin || dest.username || dest.password || dest.search || dest.hash ||
        /purchase|checkout|pay(?:ment)?\b|kauf|bestell|bezahl|delete|lösch|subscribe|abonn|sign.?in|log.?in/i.test(dest.pathname+' '+plan.button)) return refused;
    const digest = createHash('sha256').update(JSON.stringify([target.href,plan])).digest('hex');
    if (phase==='inspect') return {ok:true,plan,revision:digest};
    if (revision!==digest || !Array.isArray(values) || values.length!==plan.fields.length ||
        values.some(v => typeof v!=='string' || v.length>4000)) return refused;
    const valid = await page.evaluate(data => {
      const form = [...document.forms].find(f => f.method==='post');
      const inputs = [...form.elements].filter(e => !e.disabled && ['text','email','tel','url','textarea'].includes(e.type));
      for (const [k,e] of inputs.entries()) {
        e.value = data[k];
        if (e.value!==data[k] || e.maxLength>=0 && e.value.length>e.maxLength) return false;
      }
      return form.checkValidity();
    },values);
    if (!valid) return refused;
    if (phase==='fill') return {ok:true,revision:digest};
    permit = dest.href;
    const [response] = await Promise.all([
      page.waitForNavigation({waitUntil:'domcontentloaded',timeout:25000}),
      page.evaluate(() => [...document.forms].find(f => f.method==='post').requestSubmit()),
    ]);
    // HTTP acceptance alone cannot establish that an application arrived.
    if (!dispatched || !response || response.request().method()!=='POST') return {ok:false,dispatched};
    if (await verification()) return {ok:false,dispatched,blocked:'verification'};
    const text = await page.locator('body').innerText({timeout:3000});
    const receipt = response.ok() && page.url()===dest.href && await page.locator('form').count()===0 &&
      /(?:we (?:have )?received your (?:application|message|request)|your (?:application|message|request) (?:has been|was) (?:received|submitted|sent)|(?:bewerbung|nachricht|anfrage) (?:ist (?:bei uns )?eingegangen|wurde (?:erfolgreich )?(?:gesendet|übermittelt|eingereicht)))[.!]/iu.test(text);
    return {ok:receipt,dispatched,receipt};
  } catch {
    return {ok:false,dispatched};
  } finally { await browser.close().catch(()=>{}); }
}
