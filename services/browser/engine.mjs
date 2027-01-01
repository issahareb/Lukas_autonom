// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { liveForm, humanCheck } from './live-form.mjs';
import { cloudForm } from './cloud-form.mjs';
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { publicTarget } from './proxy.mjs';
import { createFilm, study } from './film.mjs';

// An explicit rejection by the direct search provider rules it out even as
// the last fallback. Only these server-defined destinations can be selected.
export function searchProviders(operation, text) {
  const query = encodeURIComponent(String(text || '').slice(0,1000));
  const providers = [
    {kind:'bing',url:'https://www.bing.com/search?q='+query,selector:'li.b_algo h2 a'},
    {kind:'google',url:'https://www.google.com/search?q='+query,selector:'a:has(h3)'},
  ];
  if (operation === 'search') providers.push(
    {kind:'ddg',url:'https://html.duckduckgo.com/html/?q='+query,selector:'a.result__a'},
  );
  return providers;
}

/** How much of the question the best hits contain, 0 to 1. Bing sometimes understands only the first
 * word and answers with namesakes. Same measure as searchFit in artifacts/api-server/src/lib/web-search.ts. */
export function searchFit(query, results) {
  const letters = value => value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/\b(?:\p{L}\.){2,}/gu, short => short.replaceAll('.','')+' ');
  const words = [...new Set(letters(String(query || '').replace(/\b(?:site|filetype|intitle|inurl):/gi,' ')).match(/[a-z0-9]{3,}/g) ?? [])];
  if (words.length < 2) return 1;
  const fits = results.map(r => { const all = letters(`${r.title} ${r.url} ${r.snippet || ''}`); return words.filter(word => all.includes(word)).length / words.length; });
  return fits.sort((a,b) => b-a).slice(0,3).reduce((sum,fit,_,best) => sum + fit/best.length, 0);
}

export async function extractSearchResults(page, kind) {
  return page.evaluate(kind => {
    const nodes = kind === 'bing' ? [...document.querySelectorAll('li.b_algo')] : kind === 'google' ? [...document.querySelectorAll('a:has(h3)')] : [...document.querySelectorAll('.result')];
    return nodes.map(item => {
      const anchor = kind === 'bing' ? item.querySelector('h2 a') : kind === 'google' ? item : item.querySelector('a.result__a');
      if (!anchor) return null;
      let url = anchor.href;
      try { const parsed = new URL(url); url = parsed.searchParams.get('uddg') || (parsed.pathname === '/url' ? parsed.searchParams.get('q') || parsed.searchParams.get('url') : '') || url; } catch { return null; }
      const title = (kind === 'google' ? item.querySelector('h3') : anchor)?.textContent?.trim();
      const snippet = (kind === 'bing' ? item.querySelector('p') : kind === 'ddg' ? item.querySelector('.result__snippet') : null)?.textContent?.trim() || '';
      return title && /^https?:\/\//.test(url) ? {title, url, snippet} : null;
    }).filter(Boolean).slice(0,8);
  }, kind);
}

const DESKTOP = { width: 1440, height: 1000 };
// The operator keeps the wheel this long after the last input. Then Lukas may go on.
const HOLD_MS = 5 * 60_000;
const KEYS = new Set(['Enter','Tab','Shift+Tab','Backspace','Delete','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Space','Control+A']);
const held = state => (state.heldUntil ?? 0) > Date.now();
const soon = (work, ms, otherwise) => Promise.race([work, new Promise(resolve => setTimeout(resolve, ms, otherwise).unref())]).catch(() => otherwise);
const between = (value, low, high) => Math.min(high, Math.max(low, Number(value) || 0));

/** Wallet values belong to one website. A look-alike address never gets them. */
const onSite = (url, domain) => { try { const u = new URL(url); return u.protocol === 'https:' && !u.port && !u.username && !u.password && (!domain || u.hostname === domain); } catch { return false; } };
/** Is exactly this amount on the page? 1234.5 may read 1.234,50 or 1,234.50; 24.95 inside 124.95 does not count. */
export function showsAmount(text, cent) {
  const whole = String(Math.trunc(cent / 100)), rest = String(cent % 100).padStart(2, '0');
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, "[.,'’\\s]?");
  return new RegExp(`(?<![\\d]|\\d[.,'’])${grouped}${rest === '00' ? '(?:[.,](?:00|-|–))?' : `[.,]${rest}`}(?!\\d|[.,]\\d)`).test(String(text));
}
// Only an unambiguous final line with a supported currency qualifies for prefill.
// Page text is not proof of settlement. Confirmation always belongs to the operator.
export function reviewedTotal(text, cent, currency) {
  if (!Number.isSafeInteger(cent) || cent < 1 || cent > 100_000_000 ||
      !['EUR','GBP','USD','CHF'].includes(currency)) return false;
  const lines = String(text).replace(/[\u00a0\u202f]/g, ' ').split(/\r?\n/).map(x => x.trim());
  const totals = lines.filter(x => /(?:^|\s)(?:gesamt(?:betrag|summe|preis)?|endbetrag|zu zahlen|(?:grand )?total|amount due|order total)\b/i.test(x));
  if (totals.length !== 1) return false;
  // Ambiguous receipts and other currency amounts require manual review.
  if (lines.some(x => x !== totals[0] && /(?:[€£$]|\b(?:EUR|USD|GBP|CHF)\b|\d[.,]\d{2}\b)/i.test(x))) return false;
  const m = /^(?:gesamt(?:betrag|summe|preis)?|endbetrag|zu zahlen|(?:grand )?total|amount due|order total)\s*:?\s*(?:(EUR|USD|GBP|CHF|€|£)\s*)?([0-9]+(?:[.,][0-9]{2})?)\s*(EUR|USD|GBP|CHF|€|£)?$/i.exec(totals[0]);
  if (!m || Boolean(m[1]) === Boolean(m[3])) return false;
  const unit = (m[1] || m[3]).toUpperCase();
  const [whole, fraction='00'] = m[2].split(/[.,]/);
  return (unit === '€' ? 'EUR' : unit === '£' ? 'GBP' : unit) === currency &&
    Number(whole) * 100 + Number(fraction) === cent;
}

function allowedFrame(page, frame, entry) {
  if (!frame || !onSite(page.url(), entry.domain)) return false;
  if (frame === page.mainFrame()) return true;
  if (!entry.rahmen || !entry.cent || frame.parentFrame() !== page.mainFrame()) return false;
  try {
    const providers = JSON.parse(process.env.LUKAS_WALLET_PAYMENT_FRAMES || '{}')[entry.domain];
    const url = new URL(frame.url());
    return Array.isArray(providers) && onSite(frame.url(), url.hostname) && providers.includes(url.origin);
  } catch { return false; }
}

class Refused extends Error {}

/* Without a card of its own Lukas only does ordinary work. A selector does not say what a button does,
 * so the element itself is read right before the click. Keep DELICATE in step with
 * artifacts/api-server/src/lib/browser-plan.ts. In doubt the person decides about this one step. */
export const DELICATE = /(?<!ver|ein)kauf|abschlie(?:ß|ss)|bestell|bezahl|(?<!an)zahl(?:en|ung)|\bkasse\b|überweis|ueberweis|spende|abonn|\babo\b|\bbuch(?:en|e|ung)|reservier|vertrag|kostenpflichtig|budget|\bgebot|\bbuy\b|purchase|\border(?:s|ing)?\b|check-?out|\bpay|transfer|donat|subscri|\bbook(?:ing)?\b|\bcontract|\bbid\b|lösch|loesch|entfern|kündig|kuendig|stornier|widerruf|delete|remove|\bcancel|deactivat|absend|abschick|verschick|schicken|versend|\bsend|veröffentlich|veroeffentlich|publish|\bpost(?:en)?\b|\bteilen\b|\bshare\b|einreich|submit|unterschreib|\bsign\b|\bagb\b|\bterms\b|anmeld|einlogg|log-?\s?in\b|sign-?\s?(?:in|up)\b|registr|passwor|kennwor|acheter|commander|payer|comprar|pagar|acquista/iu;
const ACTING_ADDRESS = /(?:^|[/?&=_-])(?:log-?out|abmeld|sign-?out|delete|remove|lösch|cancel|kündig|unsubscribe|confirm|bestätig|approve|pay|checkout|kasse|order|buy|purchase|transfer|subscribe|activate|accept)/i;
const AGE = /(?<!\p{L})alter(?!\p{L})|volljährig|\bage\b|years? old|\bjahre?\b|(?<!\d)(?:16|18|21)(?!\d)/iu;
const AGE_YES = /^(?:ja|yes|ok(?:ay)?|weiter|continue|enter|eintreten|betreten|bestätigen|confirm)\b|(?:über|ueber|over|mindestens|at least|ü)\s*(?:16|18|21)|(?:16|18|21)\s*(?:\+|jahre|years|oder älter|or older)|volljährig|of (?:legal )?age|alt genug|old enough/iu;
const AGE_NO = /^(?:nein|no|zurück|back|leave|verlassen)\b|\bnicht\b|\bnot\b|(?<!\p{L})(?:unter|under)\s*(?:16|18|21)/iu;
const PAPERS = /ausweis|personalausweis|führerschein|reisepass|passport|\bid[ -]?(?:card|check|document)|postident|video-?ident|schufa|geburtsdatum|date of birth/i;
const ALONE = 'Nicht ausgeführt: Dieser Schritt braucht eine eigene Freigabe des Nutzers. Denselben Schritt mit einzelfreigabe=true noch einmal vorschlagen und in vorhaben offen sagen, was er bewirkt.';
const guardHost = url => { try { const u = new URL(url); return u.protocol === 'https:' && !u.port && !u.username && !u.password ? u.hostname.toLowerCase().replace(/^www\./, '') : ''; } catch { return ''; } };

/** What an element says and does, read from the page. */
const readElement = element => element.evaluate(e => {
  const join = parts => parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  // What a person can read or hear. The technical name and id only add warnings, they are no label.
  const shown = x => join([x?.innerText, x?.value && /^(?:button|submit|reset|image)$/.test(x.type) ? x.value : '', x?.getAttribute?.('aria-label'), x?.title, x?.alt,
    ...[...(x?.querySelectorAll?.('img[alt],svg title,[aria-label]') ?? [])].slice(0, 5).map(y => y.alt || y.getAttribute('aria-label') || y.textContent)]);
  const words = x => join([shown(x), x?.getAttribute?.('name'), x?.id]);
  const acts = 'a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[role=radio],[onclick]';
  const own = e.closest(acts) ?? e, box = e.getBoundingClientRect();
  const under = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  const hit = under && (e.contains(under) || under.contains(e)) ? under.closest(acts) ?? under : null;
  const link = own.closest('a[href]') ?? hit?.closest('a[href]'), form = own.form ?? own.closest('form') ?? hit?.form ?? null;
  const submits = [own, hit].some(x => x && form && ((x.tagName === 'BUTTON' && x.type === 'submit') || (x.tagName === 'INPUT' && /^(?:submit|image)$/.test(x.type))));
  const button = form?.querySelector('button[type=submit],button:not([type]),input[type=submit]');
  const private_ = 'input[type=password],input[type=file],input[type=email],input[type=tel],textarea,[contenteditable=true],[autocomplete^=cc-],[autocomplete=one-time-code],[autocomplete*=address]';
  const field = own.matches('input,textarea,select') ? `${own.type} ${own.autocomplete} ${own.name} ${own.id} ${own.getAttribute('aria-label') ?? ''} ${own.placeholder ?? ''} ${own.labels?.[0]?.innerText ?? ''}`.toLowerCase() : '';
  const around = [];
  for (let x = own, n = 0; x && n < 8; x = x.parentElement, n++) { const text = (x.innerText || '').replace(/\s+/g, ' ').trim(); if (text.length > 1500) break; around.push(text); }
  return { named: [e, own, hit].some(x => x && shown(x)), words: [...new Set([words(e), words(own), hit ? words(hit) : ''])].join(' ').trim(), label: (own.innerText || own.value || own.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(),
    link: link ? link.href : '', submits, formPrivate: !!form?.querySelector(private_), formAsks: form ? `${form.getAttribute('action') ?? ''} ${button ? words(button) : ''}` : '',
    typing: own.matches('textarea,[contenteditable=true]') || own.isContentEditable, inForm: !!form, field, presses: own.matches('button,a[href],summary,[role=button],input[type=submit],input[type=button],input[type=image]'), around: around.at(-1) ?? '' };
});

/** The element that receives keystrokes, also inside frames such as a payment form. */
async function focused(page) {
  let frame = page.mainFrame();
  for (let depth = 0; depth < 5; depth++) {
    const handle = await frame.evaluateHandle(() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return e; });
    const element = handle.asElement();
    const inner = await element?.contentFrame();
    if (!inner) return element;
    frame = inner;
  }
  return null;
}
async function describeFocus(page) {
  const element = await focused(page).catch(() => null);
  return element?.evaluate(e => {
    const tag = e.tagName.toLowerCase();
    if (tag === 'select') return { art: 'select', name: (e.labels?.[0]?.innerText || e.getAttribute('aria-label') || '').trim().slice(0,80), optionen: [...e.options].slice(0,300).map(o => o.label.slice(0,100)), gewaehlt: e.selectedIndex };
    const typable = tag === 'textarea' || e.isContentEditable || (tag === 'input' && !['button','submit','checkbox','radio','file','image','reset','range','color'].includes(e.type));
    if (!typable) return null;
    const hints = `${e.autocomplete || ''} ${e.name || ''} ${e.id || ''}`.toLowerCase();
    const name = (e.labels?.[0]?.innerText || e.getAttribute('aria-label') || e.placeholder || '').trim().slice(0,80);
    return { art: tag === 'input' ? e.type : 'text', name, geheim: e.type === 'password' || /pass|one-time|otp|(^|[^a-z])(pin|tan|code|cvc|cvv)([^a-z]|$)|cc-|card.?num|kartennummer|iban/.test(hints) };
  }).catch(() => null) ?? null;
}

export function createEngine(proxyPort, dataDir, configureContext = async () => {}, allowed = publicTarget) {
  const sessions = new Map();
  let active = 0;
  const args = ['--disable-dev-shm-usage', '--disable-quic', '--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'];
  const launch = {
    headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined, args, proxy: { server: `http://127.0.0.1:${proxyPort}` },
    viewport: DESKTOP, locale: 'de-DE', acceptDownloads: false,
    serviceWorkers: 'block',
    // API authentication and Railway secrets must never enter Chromium's env.
    env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/tmp', LANG: 'C.UTF-8' },
  };
  const clean = (text, state) => {
    let result = String(text || '');
    for (const secret of [...state.secrets, ...state.entered].sort((a, b) => b.length - a.length)) if (secret) result = result.split(secret).join('[geschützt]');
    return result;
  };
  async function close(key) {
    const state = sessions.get(key);
    if (!state) return;
    sessions.delete(key);
    await state.context.close().catch(() => {});
  }
  async function session(name, temporary = false) {
    const key = createHash('sha256').update(name).digest('hex');
    if (sessions.get(key)?.busy) throw new Error('Diese Browsersitzung arbeitet bereits. Nicht parallel wiederholen.');
    if (sessions.has(key)) return sessions.get(key);
    if (sessions.size >= 3) {
      const idle = [...sessions].filter(([,s]) => !s.busy && !held(s)).sort((a,b) => a[1].used - b[1].used)[0];
      if (!idle) throw new Error('Browser ausgelastet. Später erneut versuchen.');
      await close(idle[0]);
    }
    // Reserve before awaiting launch so simultaneous calls cannot open a profile twice.
    const state = { key, busy: true, used: Date.now(), secrets: new Set(), entered: new Set(), context: null, page: null };
    sessions.set(key, state);
    try {
      // A blank userDataDir gives Playwright a fresh temporary profile, removed
      // on close. Public reads must not accumulate profiles on the login volume.
      const dir = temporary ? '' : resolve(dataDir, 'profiles', key);
      if (dir) await mkdir(dir, { recursive: true, mode: 0o700 });
      state.context = await chromium.launchPersistentContext(dir, launch);
      state.context.setDefaultTimeout(10000);
      await state.context.route('**/*', async route => {
        if (!/^https?:/.test(route.request().url())) return route.abort();
        return route.continue(); // public IP enforcement is in the mandatory proxy
      });
      await configureContext(state.context);
      state.context.on('page', page => { page.on('dialog', dialog => dialog.dismiss().catch(() => {}));
        // A sign-in window opens and closes by itself. The operator follows it there and back.
        if (state.page && held(state)) { state.page = page; if (state.size) page.setViewportSize(state.size).catch(() => {}); }
        page.on('close', () => { if (state.page === page) state.page = state.context.pages().filter(p => !p.isClosed()).at(-1) ?? page; });
      });
      // A persistent Chromium profile can restore a stale tab before routing is ready.
      // Keep profile storage, then reopen the saved URL through the normal guarded path.
      const startupPages = state.context.pages();
      state.page = await state.context.newPage();
      await Promise.all(startupPages.map(page => page.close()));
      if (dir) {
        state.guardFile = resolve(dir, 'wallet-guard');
        try {
          const marker = await readFile(state.guardFile, 'utf8');
          state.privateView = true;
          state.checkout = marker !== 'private';
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        state.lastFile = resolve(dir, 'last-url.json');
        try { state.lastUrl = JSON.parse(await readFile(state.lastFile, 'utf8')); } catch {}
      }
      state.busy = false;
      return state;
    } catch (error) { sessions.delete(key); await state.context?.close().catch(() => {}); throw error; }
  }
  class AmbiguousTarget extends Error {}
  async function target(page, selector) {
    if (typeof selector !== 'string' || !selector.trim()) throw new Error('Elementauswahl fehlt.');
    // Keep strict locators through dispatch, even if the DOM changes after count().
    const locator = page.locator(selector);
    const matches = await locator.count().catch(() => 0);
    if (matches > 1) throw new AmbiguousTarget();
    if (matches) return locator;
    const text = selector.startsWith('text=') || selector.startsWith('//') ? locator : page.getByText(selector, { exact: false });
    const texts = await text.count();
    if (texts > 1) throw new AmbiguousTarget();
    if (texts) return text;
    // Card fields usually live in a frame of the payment provider.
    const inner = [];
    for (const frame of page.frames()) if (frame !== page.mainFrame()) {
      const found = frame.locator(selector), count = await found.count().catch(() => 0);
      if (count > 1) throw new AmbiguousTarget();
      if (count) inner.push(found);
    }
    if (inner.length > 1) throw new AmbiguousTarget();
    return inner[0] ?? text;
  }
  async function navigate(page, url) {
    await allowed(url);
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
    return response?.status() ?? null;
  }
  async function seal(state, checkout = false) {
    // Persist only restrictions, never payment details. Apply before the first write.
    state.privateView = true;
    state.checkout ||= checkout;
    if (state.guardFile) await writeFile(state.guardFile, state.checkout ? 'checkout' : 'private', { mode: 0o600 });
  }
  async function snapshot(state, picture) {
    // String substitution cannot cover splits, short values or transformed echoes.
    if (state.privateView) return { url: '', titel: '', text: '[geschützt]', links: [], medien: [], felder: [], bild: null };
    const page = state.page;
    const data = await page.evaluate(() => ({
      titel: document.title, text: (document.body?.innerText || '').slice(0, 20000),
      links: [...new Set([...document.querySelectorAll('a[href]')].map(a => `${(a.innerText || '').trim().slice(0,100)} -> ${a.href}`))].slice(0, 150),
      medien: [...new Set([...document.querySelectorAll('img,video,video source')].map(e => e.currentSrc || e.src).filter(Boolean))].slice(0,80),
      felder: [...document.querySelectorAll('input,textarea,select,button,a,[role=button]')].filter(e => e.getClientRects().length).slice(0,80).map(e => `${e.tagName.toLowerCase()}${e.type ? ':' + e.type : ''} ${e.id ? '#' + e.id : e.name || e.getAttribute('aria-label') || (e.innerText || '').trim().slice(0,80)}`),
    }));
    for (const frame of page.frames()) if (frame !== page.mainFrame() && data.felder.length < 100) {
      const inside = await soon(frame.evaluate(() => [...document.querySelectorAll('input,select')].filter(e => e.getClientRects().length).slice(0,10).map(e => `${e.tagName.toLowerCase()}${e.type ? ':' + e.type : ''} ${e.id ? '#' + e.id : e.name || e.getAttribute('aria-label') || e.placeholder || ''}`)), 1000, []);
      data.felder.push(...inside.map(field => `${field} (Rahmen ${URL.canParse(frame.url()) ? new URL(frame.url()).hostname : ''})`));
    }
    let image = null;
    // A page can echo a filled secret anywhere, not only in password fields.
    // Suppress pictures for credential-bearing sessions; text is redacted below.
    if (picture && !state.secrets.size && !state.entered.size) image = (await page.screenshot({ type: 'jpeg', quality: 50, timeout: 5000, mask: [page.locator('input[type=password]')] }).catch(() => null))?.toString('base64') || null;
    const url = page.url();
    if (state.lastFile && /^https?:/.test(url) && !state.entered.size && !state.secrets.size) await writeFile(state.lastFile, JSON.stringify(url), { mode: 0o600 });
    // Redact values before JSON escaping, without changing property names or image bytes.
    const redact = value => Array.isArray(value) ? value.map(redact) : clean(value, state);
    return { ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, redact(v)])), url: redact(url), bild: image };
  }
  /**
   * The connection for pictures stays open while someone looks. A phone gets twice the pixels, set
   * once: asking for a larger picture each time makes the page lay itself out again.
   */
  async function lens(state, page, size) {
    const sharp = held(state) && size.width < 900;
    if (state.lens?.page === page && state.lens.sharp === sharp && state.lens.width === size.width && state.lens.height === size.height) return state.lens.cdp;
    await dropLens(state);
    const cdp = await state.context.newCDPSession(page);
    if (sharp) await cdp.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 2, mobile: false });
    state.lens = { page, cdp, sharp, ...size };
    return cdp;
  }
  async function dropLens(state) {
    const old = state.lens; state.lens = null;
    if (!old) return;
    await old.cdp.detach().catch(() => {});
    if (old.sharp && !old.page.isClosed()) await old.page.setViewportSize({ width: old.width, height: old.height }).catch(() => {});
  }
  /** One picture of the visible page for the operator. It never goes to the model. One at a time. */
  function frame(state, last) {
    const next = (state.frames ?? Promise.resolve()).then(() => capture(state, last));
    state.frames = next.catch(() => {});
    return next;
  }
  async function capture(state, last) {
    const page = state.page;
    const base = { ok: true, offen: true, url: page.url(), titel: await soon(page.title(), 1000, ''), arbeitet: state.busy, uebernommen: held(state) };
    if (!/^https?:/.test(base.url)) return { ...base, bild: null };
    const size = page.viewportSize() ?? DESKTOP;
    const cdp = await lens(state, page, size);
    const { data } = await soon(cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: held(state) ? 70 : 50 }), 8000, {});
    if (!data) return { ...base, bild: null };
    const stand = createHash('sha256').update(data).digest('hex').slice(0, 16);
    return { ...base, breite: size.width, hoehe: size.height, stand, ...(stand === last ? { gleich: true } : { bild: data }), feld: held(state) ? await soon(describeFocus(page), 1500, null) : null };
  }
  /** What a person typed into a secret field must not come back to the model in a later page text. */
  async function remember(state) {
    const field = await describeFocus(state.page);
    if (!field?.geheim) { state.typed = null; return; }
    const value = await (await focused(state.page))?.evaluate(e => e.value || '').catch(() => '');
    if (state.typed) state.entered.delete(state.typed);
    state.typed = value && value.length >= 3 ? value : null;
    if (state.typed) state.entered.add(state.typed);
  }
  /** "Germany" may be offered as DE, a month as 03. Value first, then label. */
  const choose = async (field, wanted) => { await field.selectOption({ value: wanted }, { timeout: 1500 }).catch(() => field.selectOption({ label: wanted }, { timeout: 1500 })); };
  async function apply(state, input) {
    const page = state.page, size = page.viewportSize() ?? DESKTOP;
    const at = [between(input.x, 0, 1) * size.width, between(input.y, 0, 1) * size.height];
    switch (input.art) {
      case 'klick': state.typed = null; await page.mouse.click(...at, { clickCount: input.doppelt === true ? 2 : 1 }); await page.waitForTimeout(150); break;
      case 'scroll': await page.mouse.move(...at); await page.mouse.wheel(between(input.dx, -3000, 3000), between(input.dy, -3000, 3000)); await page.waitForTimeout(80); break;
      case 'text': { const text = String(input.text ?? '').slice(0, 5000); if (text.length > 200) await page.keyboard.insertText(text); else await page.keyboard.type(text); await remember(state); break; }
      case 'taste': {
        if (!KEYS.has(input.taste)) throw new Error('Taste nicht erlaubt.');
        const leaves = ['Enter', 'Tab', 'Shift+Tab'].includes(input.taste);
        if (leaves) await remember(state);
        await page.keyboard.press(input.taste);
        if (leaves) state.typed = null; else await remember(state);
        if (input.taste === 'Enter') await page.waitForTimeout(250);
        break;
      }
      // The operator picks an entry of the wallet. Its value travels from the vault to the page, not through the dashboard.
      case 'einsetzen': {
        const field = await focused(page), frame = await field?.ownerFrame();
        if (!field || !input.domain || input.rahmen || typeof input.wert !== 'string' || !input.wert ||
            !allowedFrame(page, frame, input) || (input.passwort && await field.evaluate(e => e.type) !== 'password'))
          throw new Refused('Diese Daten gehören nicht zu dieser Seite.');
        await seal(state);
        if (!allowedFrame(page, await field.ownerFrame(), input)) throw new Refused('Ziel geändert.');
        if (input.passwort && !(await field.evaluate(e => e.isConnected && e.type === 'password'))) throw new Refused('Passwortfeld fehlt.');
        await field.fill(input.wert);
        state.typed = null;
        break;
      }
      case 'waehle': await (await focused(page))?.selectOption({ index: between(input.index, 0, 300) }); break;
      case 'gehe': await navigate(page, /^https?:\/\//i.test(input.url) ? input.url : `https://${input.url}`); break;
      case 'neu': await page.reload({ waitUntil: 'domcontentloaded' }); break;
      case 'zurueck': if (!await page.goBack({ waitUntil: 'domcontentloaded' }) && state.context.pages().length > 1) await page.close(); break;
      default: throw new Error('Unbekannte Eingabe.');
    }
  }
  /** The operator watches Lukas or takes over. Only the dashboard calls this, never a tool. */
  async function oversee(operation, input) {
    if (typeof input.sitzung !== 'string' || !input.sitzung || input.sitzung.length > 200) throw new Error('Ungültige Sitzung.');
    const key = createHash('sha256').update(input.sitzung).digest('hex');
    let state = sessions.get(key);
    if (operation === 'watch') return state?.page ? frame(state, input.stand) : { ok: true, offen: false };
    if (operation === 'takeover' && input.an !== true) {
      if (state) {
        const release = state.owner = Symbol();
        state.heldUntil = 0;
        state.used = Date.now();
        await state.turn;
        await state.frames;
        if (state.owner === release) {
          state.typed = null;
          state.size = null;
          await dropLens(state);
          if (state.owner === release) await state.page?.setViewportSize(DESKTOP).catch(() => {});
        }
      }
      return { ok: true, offen: Boolean(state?.page) };
    }
    if (operation === 'takeover') {
      if (!state) { state = await session(input.sitzung); if (state.lastUrl) await navigate(state.page, state.lastUrl).catch(() => {}); }
      if (!state.page) return { ok: true, offen: false };
      state.heldUntil = Date.now() + HOLD_MS; state.used = Date.now();
      state.owner = Symbol();
      // The page takes the shape of the operator's screen, so a phone gets the phone layout.
      state.size = { width: Math.round(between(input.breite || DESKTOP.width, 320, 1440)), height: Math.round(between(input.hoehe || DESKTOP.height, 320, 1000)) };
      await state.page.setViewportSize(state.size);
      return frame(state);
    }
    if (!state?.page || !held(state)) return { ok: false, abgelaufen: true };
    if (!Array.isArray(input.eingaben) || input.eingaben.length < 1 || input.eingaben.length > 50) throw new Error('1 bis 50 Eingaben erforderlich.');
    // Keystrokes arrive in several requests. One after the other keeps their order.
    const owner = state.owner;
    const turn = (state.turn ?? Promise.resolve()).then(async () => {
      let fehler = false;
      for (const entry of input.eingaben) {
        if (state.owner !== owner || !held(state)) return { ok: false, abgelaufen: true };
        state.heldUntil = Date.now() + HOLD_MS; state.used = Date.now();
        try { await apply(state, entry); } catch (error) { fehler = error instanceof Refused ? error.message : 'Eingabe nicht ausgeführt.'; break; }
      }
      if (state.owner !== owner) return { ok: false, abgelaufen: true };
      return { ...await frame(state, input.stand), ...(fehler ? { fehler } : {}) };
    });
    state.turn = turn.catch(() => {});
    return turn;
  }
  // The key stays between the two backend services. Never create a persistent
  // profile or fall back to another tab when a temporary session is missing.
  async function cloudLive(input) {
    if (!/^[0-9a-f-]{36}$/.test(input.key)) throw new Error('Invalid live session');
    const name='cloud-form-'+input.key;
    const key=createHash('sha256').update(name).digest('hex');
    const unavailable={ok:false,offen:false,abgelaufen:true,dispatched:false};
    let state=sessions.get(key);
    if (input.phase==='close') {
      if (state?.formOrigin) await close(key);
      return {ok:true};
    }
    if (input.phase==='open') {
      if (state || active>=2) return unavailable;
      const url=new URL(input.url);
      if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash) return unavailable;
      active++;
      try {
        state=await session(name,true);
        state.formOrigin=url.origin;
        state.busy=true;
        state.deadline=Date.now()+12*60_000;
        await navigate(state.page,url.href);
      } catch {
        if (state) await close(key);
        return unavailable;
      } finally { active--; if(state) state.busy=false; }
    }
    if (!state?.formOrigin || state.busy || state.deadline<Date.now()) return unavailable;
    if (['watch','takeover','control'].includes(input.phase)) {
      if (!state.viewing) return unavailable;
      if (input.phase==='control' && (!Array.isArray(input.eingaben) ||
          input.eingaben.some(e=>!['klick','scroll','text','taste','waehle'].includes(e?.art)))) return unavailable;
      const view=await oversee(input.phase,{...input,sitzung:name});
      if (view.url) view.url=new URL(view.url).origin;
      return view;
    }
    if (!['open','resume','apply','finish','view'].includes(input.phase)) return unavailable;
    if (held(state)) return unavailable;
    state.busy=true;
    state.viewing=false;
    state.used=Date.now();
    try {
      if (input.phase==='view') { state.viewing=true; return {ok:true}; }
      const result=await liveForm(state,input);
      state.viewing=!!result.help || input.phase==='apply' && result.ok;
      return result;
    } catch { return {ok:false,dispatched:!!state.applied}; }
    finally { state.busy=false; }
  }

  const film = createFilm({ executablePath: launch.executablePath, env: launch.env, args });
  async function run(operation, input) {
    if (['watch', 'takeover', 'control'].includes(operation)) return oversee(operation, input);
    if (operation === 'cloud-live') return cloudLive(input);
    if (operation === 'film') return film(input);
    if (active >= 2) throw new Error('Browser ausgelastet. Später erneut versuchen.');
    if (operation === 'cloud-form') {
      active++;
      try { return await cloudForm(launch,allowed,input,configureContext); }
      finally { active--; }
    }
    if (operation === 'operate' && (!Array.isArray(input.schritte) || input.schritte.length < 1 || input.schritte.length > 40)) throw new Error('1 bis 40 Schritte erforderlich.');
    const name = operation === 'operate' ? input.sitzung : `read-${crypto.randomUUID()}`;
    if (typeof name !== 'string' || name.length > 200) throw new Error('Ungültige Sitzung.');
    active++;
    let state, timer;
    try {
      if (operation === 'operate') {
        const own = sessions.get(createHash('sha256').update(name).digest('hex'));
        if (own && held(own)) return { ok: false, uebernommen: true };
      }
      state = await session(name, operation !== 'operate'); state.busy = true;
      const owner = state.owner;
      const interrupted = () => held(state) || state.owner !== owner;
      if (interrupted()) return { ok: false, uebernommen: true };
      if (state.size) { state.size = null; await dropLens(state); await state.page.setViewportSize(DESKTOP); } // The operator's hold ran out.
      timer = setTimeout(() => { void close(state.key); }, 150000);
      let page = state.page;
      let status = null;
      if (operation === 'search' || operation === 'search-independent') {
        let best = null;
        for (const provider of searchProviders(operation,input.query)) {
          try {
            status = await navigate(page, provider.url);
            if (status && status >= 400) continue;
            await page.locator(provider.selector).first().waitFor({state:'visible',timeout:5000}).catch(()=>{});
            const results = await extractSearchResults(page, provider.kind);
            if (!results.length) continue;
            const fit = searchFit(input.query, results);
            if (!best || fit > best.fit) best = {fit,results,provider:provider.kind};
            if (fit >= 0.4) break;
          } catch { /* Try a different public search provider; never solve a challenge. */ }
        }
        if (best) return {ok:true,results:best.results,provider:best.provider};
        return {ok:false,fehler:'Die Suchanbieter liefern keine lesbaren Treffer oder verlangen eine Browserprüfung. Keine Ergebnisse verifiziert.'};
      }
      if (operation === 'render') {
        status = await navigate(page, input.url);
        if (status && status >= 400) return { ok: false, status, fehler: `Website antwortet mit HTTP ${status}.` };
        const scrolls = Math.max(0, Math.min(20, Number(input.scrolls) || 0));
        let height = 0;
        for (let i=0; i<scrolls; i++) {
          const next = await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); return document.body.scrollHeight; });
          await page.waitForTimeout(400);
          if (next === height) break;
          height = next;
        }
        return { ok: true, status, ...await snapshot(state, false) };
      }
      if (operation === 'study') {
        status = await navigate(page, input.url);
        if (status && status >= 400) return { ok: false, status, fehler: `Website antwortet mit HTTP ${status}.` };
        return { ok: true, status, url: page.url(), ...await study(page, input.bilder === true) };
      }
      const credentials = input.zugang || {};
      if (typeof credentials !== 'object' || Array.isArray(credentials)) throw new Error('Ungültige Zugangsdaten.');
      for (const value of Object.values(credentials)) if (typeof value === 'string' && value) state.secrets.add(value);
      // Entries of the wallet carry their website: {wert, domain, rahmen?, offen?, cent?}.
      const wallet = input.tresor || {};
      if (typeof wallet !== 'object' || Array.isArray(wallet)) throw new Error('Ungültige Wallet-Daten.');
      const names = value => [...String(value || '').matchAll(/\{\{([A-Z][A-Z0-9_]*)\}\}/g)].map(match => match[1]);
      const guarded = value => names(value).filter(name => Object.hasOwn(wallet, name));
      const fill = value => String(value || '').replace(/\{\{([A-Z][A-Z0-9_]*)\}\}/g, (_all, name) => {
        const found = Object.hasOwn(wallet, name) ? wallet[name]?.wert : credentials[name];
        if (typeof found !== 'string') throw new Error(`Zugang ${name} fehlt.`);
        return found;
      });
      // Validate every placeholder before taking any action. An address line is no place for a password.
      for (const step of input.schritte) { if (guarded(step.url).length) throw new Error('Wallet-Daten gehören nicht in eine Adresse.'); for (const value of [step.url, step.text, step.wert]) if (value !== undefined) fill(value); }
      if (state.checkout) return { ok:false, fehler:'Zahlung im geschützten Browser manuell abschließen. Neue Sitzung für weitere Aufträge verwenden.' };
      let payment = null;
      const checkPayment = async entry => {
        if (!entry.domain || !onSite(state.page.url(), entry.domain)) throw new Refused('Nicht bezahlt: Die Zahlung ist nur für ' + entry.domain + ' freigegeben.');
        if (payment && (entry.domain !== payment.domain || entry.cent !== payment.cent || entry.waehrung !== payment.waehrung)) throw new Refused('Zahlungsauftrag geändert.');
        if (!reviewedTotal(await state.page.locator('body').innerText(), entry.cent, entry.waehrung))
          throw new Refused('Nicht bezahlt: Der freigegebene Betrag steht nicht eindeutig mit Währung auf der Seite.');
      };
      const enter = async (selector, value, write) => {
        const locator = await target(state.page, selector);
        const keys = guarded(value);
        if (!keys.length) {
          if (payment) throw new Refused('Zahlung manuell abschließen.');
          return write(locator, fill(value));
        }
        const name = keys[0], entry = wallet[name], isCard = name.startsWith('KARTE_');
        if (keys.length !== 1 || value !== '{{' + name + '}}' || !entry.wert ||
            (!isCard && payment) || (!entry.domain && !name.startsWith('ADRESSE_')))
          throw new Refused('Wallet-Feld nicht eindeutig.');
        if (isCard) await checkPayment(entry);
        const field = await locator.elementHandle();
        const frame = await field?.ownerFrame();
        if (!allowedFrame(state.page, frame, entry))
          throw new Refused('Nicht ausgefüllt: Diese Daten gehören zu ' + entry.domain + ', geöffnet ist eine andere Seite.');
        const needsPassword = entry.passwort || name === 'PASSWORT';
        if (needsPassword && await field.evaluate(e => e.type) !== 'password')
          throw new Refused('Nicht ausgefüllt: Ein Passwort gehört nur in ein Passwortfeld.');
        await seal(state, isCard);
        if (isCard) { await checkPayment(entry); payment = entry; }
        // Pin the checked node. Never re-resolve the selector or type into mutable keyboard focus.
        if (interrupted() || !allowedFrame(state.page, await field.ownerFrame(), entry) ||
            !await field.evaluate((e, pw) => e.isConnected && (!pw || e.type === 'password'), needsPassword))
          throw new Refused('Ziel geändert.');
        await write(field, entry.wert);
      };
      if (page.url() === 'about:blank' && input.schritte[0].art !== 'oeffne' && state.lastUrl) await navigate(page, state.lastUrl);
      const guard = input.schutz ?? null;
      if (guard && (Object.keys(wallet).length || Object.keys(credentials).length || !(
        (guard.art === 'sitzung' && Array.isArray(guard.hosts) && guard.hosts.length && guard.hosts.every(host => typeof host === 'string' && host.includes('.'))) ||
        (guard.art === 'alter' && Number.isInteger(guard.alter) && guard.alter >= 18)))) throw new Error('Ungültiger Schutz.');
      const allowedHere = url => { const host = guardHost(url); return !!host && guard.hosts.some(own => host === own || host.endsWith('.' + own)); };
      /** Checks one step without a card of its own. A click returns the checked node, so that nothing else is clicked. */
      const watch = async step => {
        if (!guard) return null;
        if (JSON.stringify(step).includes('{{') || step.art === 'lade_hoch') throw new Refused(ALONE);
        if (step.art === 'warte' || step.art === 'scrolle') return null;
        if (step.art === 'oeffne') { if (!guardHost(step.url) || (guard.art === 'sitzung' && !allowedHere(step.url)) || ACTING_ADDRESS.test(new URL(step.url).pathname + new URL(step.url).search)) throw new Refused(ALONE); return null; }
        if (guard.art === 'sitzung' && !allowedHere(state.page.url())) throw new Refused(ALONE);
        if (step.art === 'taste') {
          if (guard.art !== 'sitzung' || !KEYS.has(step.taste || 'Enter')) throw new Refused(ALONE);
          if (!['Enter', 'Space'].includes(step.taste || 'Enter')) return null;
          const element = await focused(state.page), seen = element && await readElement(element);
          if (!seen || (step.taste === 'Space' ? false : seen.typing) || (seen.presses && DELICATE.test(seen.words)) || (seen.inForm && (seen.formPrivate || DELICATE.test(seen.formAsks)))) throw new Refused(ALONE);
          return null;
        }
        const element = await (await target(state.page, step.wahl)).elementHandle();
        await element?.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
        const seen = element && await readElement(element);
        if (!seen) throw new Refused(ALONE);
        if (step.art === 'tippe' || step.art === 'waehle') {
          if (guard.art !== 'sitzung' || /password|passwor|one-time|otp|(^|[^a-z])(pin|tan|cvc|cvv)([^a-z]|$)|cc-|card.?num|kartennummer|iban/.test(seen.field)) throw new Refused(ALONE);
          return element;
        }
        if (step.art !== 'klicke' || !seen.named || seen.words.length > 600) throw new Refused(ALONE);
        if (guard.art === 'alter') {
          // The answer the person has just given, to a question that is really about their age.
          const asked = Math.max(18, ...[...seen.around.matchAll(/(?<!\d)(\d{2})(?!\d)/g)].map(m => Number(m[1])).filter(n => n > 18 && n <= 25));
          if (!AGE.test(seen.around) || !AGE_YES.test(seen.label) || AGE_NO.test(seen.label) || PAPERS.test(seen.around) || guard.alter < asked ||
              /kauf|bestell|bezahl|\bbuy\b|\border\b|\bpay|passwor|anmeld|log-?in/i.test(seen.label) || seen.formPrivate) throw new Refused(ALONE);
          return element;
        }
        if (DELICATE.test(seen.words) || (seen.submits && (seen.formPrivate || DELICATE.test(seen.formAsks)))) throw new Refused(ALONE);
        if (seen.link && /^https?:/i.test(seen.link) && (!allowedHere(seen.link) || ACTING_ADDRESS.test(new URL(seen.link).pathname + new URL(seen.link).search))) throw new Refused(ALONE);
        if (seen.link && !/^(?:https?:|javascript:)/i.test(seen.link)) throw new Refused(ALONE);
        return element;
      };
      const steps = []; let alone = false;
      const needsPerson = () => ({ok:false,humanCheck:true,schritte:steps});
      for (const [index, step] of input.schritte.entries()) {
        if (interrupted()) { steps.push({ nummer:index+1, art:step.art, ok:false, info:'Nicht ausgeführt: Der Nutzer hat den Browser gerade übernommen.' }); break; }
        try {
          if (payment && !['tippe','waehle','warte'].includes(step.art)) {
            await checkPayment(payment);
            throw new Refused('Zahlung nur durch den Nutzer im geschützten Browser abschließen.');
          }
          if (step.art!=='oeffne' && await humanCheck(state.page)) return needsPerson();
          const checked = await watch(step);
          switch(step.art) {
            case 'oeffne': status = await navigate(page, fill(step.url)); if (status >= 400) throw new Error(`HTTP ${status}`); break;
            case 'klicke': { const popup = page.waitForEvent('popup', {timeout:1500}).catch(() => null); await (checked ?? await target(page, step.wahl)).click(); const opened = await popup; if (opened) { state.page = opened; page = opened; await opened.waitForLoadState('domcontentloaded'); } break; }
            case 'tippe': await enter(step.wahl, step.text, (field, value) => field.fill(value)); break;
            case 'taste': await state.page.keyboard.press(step.taste || 'Enter'); break;
            case 'waehle': await enter(step.wahl, step.wert, choose); break;
            case 'lade_hoch': {
              const root = await realpath(resolve(dataDir,'uploads'));
              const file = await realpath(resolve(root,String(step.datei || '')));
              if (!file.startsWith(root + sep)) throw new Error('Datei muss im Browser-Uploadordner liegen.');
              await (await target(state.page,step.wahl)).setInputFiles(file); break;
            }
            case 'scrolle': for(let i=0;i<Math.max(0,Math.min(20,Number(step.anzahl)||3));i++) { await state.page.evaluate(() => window.scrollBy(0,innerHeight*0.9)); await state.page.waitForTimeout(200); } break;
            case 'warte': if(step.wahl) await (await target(state.page,step.wahl)).waitFor({state:'visible',timeout:Math.min(20000,Number(step.timeout)||10000)}); else await state.page.waitForTimeout(Math.min(15000,Math.max(0,Number(step.ms)||1000))); break;
            default: throw new Error('Unbekannter Browserschritt.');
          }
          steps.push({ nummer:index+1, art:step.art, ok:true, info:'ausgeführt' });
        } catch (error) {
          alone ||= error instanceof Refused && error.message === ALONE;
          const info = error instanceof Refused ? error.message : error instanceof AmbiguousTarget
            ? 'Mehrere Treffer. Ziel eindeutig auswählen und Zustand prüfen.'
            : 'Schritt fehlgeschlagen. Nicht automatisch wiederholen. Seitenzustand prüfen.';
          steps.push({ nummer:index+1, art:step.art, ok:false, info,
            ...(error instanceof AmbiguousTarget ? { reason: 'ambiguous_target' } : {}) });
          break;
        }
      }
      if (await humanCheck(state.page)) return needsPerson();
      // A quick takeover and release still invalidates the old plan and its snapshot.
      const result = interrupted() ? null : await snapshot(state, true);
      if (!result || interrupted()) return { ok: false, uebernommen: true, schritte: steps };
      return { ok: steps.length === input.schritte.length && steps.every(s=>s.ok), schritte: steps, ...(alone ? { einzeln: true } : {}), ...result };
    } catch { return { ok:false, fehler:'Browserauftrag fehlgeschlagen. Erreichbarkeit, Seitenzugriff oder Sitzung prüfen; ausgeführte Aktionen nicht blind wiederholen.' }; }
    finally { clearTimeout(timer); active--; if(state) { state.busy=false; state.used=Date.now(); if(operation!=='operate') await close(state.key); } }
  }
  const cleanup = setInterval(() => { for(const [key,state] of sessions) if(!state.busy && (state.deadline<Date.now() || (!held(state) && Date.now()-state.used>600000))) void close(key); },60000);
  cleanup.unref();
  return { run, async ready() { const b=await chromium.launch(launch); try { const p=await b.newPage(); await p.setContent('<body><script>document.body.dataset.ready="yes"</script></body>'); if(await p.locator('body').getAttribute('data-ready')!=='yes') throw new Error('Browser probe failed'); } finally { await b.close(); } }, async close() { clearInterval(cleanup); await Promise.all([...sessions.keys()].map(close)); } };
}
