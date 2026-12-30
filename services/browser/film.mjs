// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Two jobs for motion videos. study() reads a company page the way a designer would: facts, colours,
 * typeface, logo, pictures. film() photographs an animated document frame by frame. The document was
 * written by a model after it had read a foreign website, so it runs without any network, in a fresh
 * browser that knows neither the profiles nor the wallet.
 */
import { chromium } from 'playwright';

const HTML_LIMIT = 9 * 1024 * 1024;
const FRAMES_PER_CALL = 60;
const SAMPLES_PER_CALL = 16;
const CALL_MS = 140_000;
/** The API sends the document with its pictures. Every other job stays at the small limit. */
export const FILM_REQUEST_LIMIT = 10 * 1024 * 1024;

const whole = (value, low, high, name) => {
  if (!Number.isInteger(value) || value < low || value > high) throw new Error(`Ungültiger Wert: ${name}.`);
  return value;
};

/** Put every animation of the page at one moment. The same moment always gives the same picture. */
const seek = async second => {
  for (const animation of document.getAnimations()) {
    animation.pause();
    animation.currentTime = second * 1000;
  }
  for (const svg of document.querySelectorAll('svg')) { svg.pauseAnimations?.(); svg.setCurrentTime?.(second); }
  if (typeof window.film === 'function') await window.film(second);
};

/** What a viewer would notice at this moment: cut text, tiny text, an empty picture. */
const inspect = () => {
  const W = innerWidth, H = innerHeight, found = [];
  let visible = 0;
  const shown = element => {
    let opacity = 1;
    for (let e = element; e instanceof Element; e = e.parentElement) {
      const style = getComputedStyle(e);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      opacity *= Number(style.opacity);
    }
    return opacity > 0.35;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && found.length < 12; node = walker.nextNode()) {
    const text = node.data.trim(), parent = node.parentElement;
    if (!text || !parent || ['SCRIPT', 'STYLE', 'TITLE'].includes(parent.tagName) || !shown(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (!box.width || box.right <= 0 || box.bottom <= 0 || box.left >= W || box.top >= H) continue;
    visible++;
    if (parent.closest('[data-dekor]')) continue;
    const label = text.replace(/\s+/g, ' ').slice(0, 60);
    const em = parseFloat(getComputedStyle(parent).fontSize);
    let clipped = false;
    for (let e = parent; e && e !== document.body && !clipped; e = e.parentElement) {
      const style = getComputedStyle(e), frame = e.getBoundingClientRect();
      if (!/hidden|clip/.test(style.overflowX + style.overflowY) || frame.width > W * 0.98) continue;
      // The box of a line is taller than its letters. A tight line height is not cut text.
      clipped = box.right > frame.right + em * 0.12 || box.left < frame.left - em * 0.12 || box.bottom > frame.bottom + em * 0.4 || box.top < frame.top - em * 0.4;
    }
    if (clipped) found.push({ art: 'verdeckt', text: label });
    else if (box.left < -4 || box.top < -em * 0.4 || box.right > W + 4 || box.bottom > H + em * 0.4) found.push({ art: 'abgeschnitten', text: label });
    if (em * (box.height && parent.offsetHeight ? parent.getBoundingClientRect().height / parent.offsetHeight : 1) < Math.min(W, H) * 0.02) found.push({ art: 'zu klein', text: label });
  }
  const pictures = [...document.querySelectorAll('img,svg,canvas')].filter(e => {
    const box = e.getBoundingClientRect();
    return box.width > 40 && box.height > 40 && box.right > 0 && box.bottom > 0 && box.left < W && box.top < H && shown(e);
  }).length;
  if (!visible && !pictures) found.push({ art: 'leer', text: '' });
  return found;
};

export function createFilm({ executablePath, env, args }) {
  // One film at a time. Reading pages and signing in must not wait for hundreds of pictures.
  let queue = Promise.resolve(), waiting = 0;

  async function shoot(input) {
    const { html, art } = input;
    if (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html) > HTML_LIMIT) throw new Error('Ungültiges Filmdokument.');
    const size = { width: whole(input.breite, 320, 1920, 'breite'), height: whole(input.hoehe, 320, 1920, 'hoehe') };
    let moments;
    if (art === 'pruefen') {
      moments = input.zeiten;
      if (!Array.isArray(moments) || !moments.length || moments.length > SAMPLES_PER_CALL ||
          moments.some(t => !Number.isFinite(t) || t < 0 || t > 180)) throw new Error('Ungültige Zeiten.');
    } else if (art === 'bilder') {
      const fps = whole(input.fps, 10, 60, 'fps'), from = whole(input.von, 0, 10800, 'von');
      const to = whole(input.bis, from + 1, from + FRAMES_PER_CALL, 'bis');
      moments = Array.from({ length: to - from }, (_, i) => (from + i) / fps);
    } else throw new Error('Unbekannter Filmauftrag.');

    const browser = await chromium.launch({
      headless: true, executablePath, env,
      // Without threaded animation the same moment gives the same bytes, in whichever call it is taken.
      // Nothing listens on this proxy. Together with offline mode and the route below there is no way out.
      args: [...args, '--mute-audio', '--disable-threaded-animation'], proxy: { server: 'http://127.0.0.1:9' },
    });
    const timer = setTimeout(() => { void browser.close().catch(() => {}); }, CALL_MS);
    try {
      const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, offline: true, acceptDownloads: false, serviceWorkers: 'block', reducedMotion: 'no-preference' });
      await context.route('**/*', route => route.abort());
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', error => { if (problems.length < 8) problems.push(String(error?.message ?? error).slice(0, 300)); });
      page.on('dialog', dialog => dialog.dismiss().catch(() => {}));
      page.on('popup', popup => popup.close().catch(() => {}));
      await page.setContent(html, { waitUntil: 'load', timeout: 20_000 });
      await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode().catch(() => {}))]));
      const camera = await context.newCDPSession(page);
      const pictures = [], findings = [];
      // The first picture after loading is rastered differently. Take it once and throw it away,
      // so that the seam between two calls stays invisible.
      await page.evaluate(seek, moments[0]);
      await camera.send('Page.captureScreenshot', { format: 'jpeg', quality: 50 });
      for (const second of moments) {
        await page.evaluate(seek, second);
        if (art === 'pruefen') {
          for (const finding of await page.evaluate(inspect)) findings.push({ zeit: second, ...finding });
          const scale = Math.min(1, 640 / Math.max(size.width, size.height));
          const { data } = await camera.send('Page.captureScreenshot', { format: 'jpeg', quality: 72, clip: { x: 0, y: 0, ...size, scale } });
          pictures.push(data);
        } else pictures.push((await camera.send('Page.captureScreenshot', { format: 'jpeg', quality: 93, optimizeForSpeed: true })).data);
      }
      return { ok: true, bilder: pictures, ...(art === 'pruefen' ? { befunde: findings.slice(0, 40), fehler: problems } : {}) };
    } finally { clearTimeout(timer); await browser.close().catch(() => {}); }
  }

  return function film(input) {
    if (waiting >= 3) throw new Error('Filmstudio ausgelastet. Später erneut versuchen.');
    waiting++;
    const job = queue.then(() => shoot(input));
    queue = job.catch(() => {}).finally(() => { waiting--; });
    return job.catch(() => ({ ok: false, fehler: ['Der Film konnte nicht aufgenommen werden.'] }));
  };
}

/** Facts and look of one page. Runs inside the guarded session of the engine. */
export async function study(page, withPictures) {
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i++) { scrollBy(0, innerHeight * 0.9); await new Promise(done => setTimeout(done, 180)); }
    scrollTo(0, 0);
  }).catch(() => {});
  const facts = await page.evaluate(() => {
    const meta = name => document.querySelector(`meta[name="${name}"],meta[property="${name}"]`)?.content?.trim().slice(0, 400) || '';
    const hex = value => {
      const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(value);
      return !m || Number(m[4] ?? 1) < 0.6 ? null : '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('');
    };
    const areas = new Map(), buttons = new Map(), texts = new Map(), fonts = new Map();
    const add = (map, key, weight) => { if (key) map.set(key, (map.get(key) ?? 0) + weight); };
    let checked = 0;
    for (const e of document.querySelectorAll('body, body *')) {
      const box = e.getBoundingClientRect();
      if (!box.width || !box.height || box.top > 6000) continue;
      if (++checked > 2500) break;
      const style = getComputedStyle(e);
      const fill = hex(style.backgroundColor);
      if (e.matches('a,button,[role=button]') && box.height > 24 && box.height < 120 && box.width < 500) add(buttons, fill, 1);
      else add(areas, fill, box.width * Math.min(box.height, 2000));
      const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join('');
      if (own) { add(texts, hex(style.color), own.length); add(fonts, style.fontFamily.split(',')[0].replace(/["']/g, '').trim(), own.length); }
    }
    const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key]) => key);
    const host = location.hostname.replace(/^www\./, '');
    return {
      titel: document.title.slice(0, 200), beschreibung: meta('description') || meta('og:description'), sprache: document.documentElement.lang.slice(0, 10),
      name: meta('og:site_name'),
      ueberschriften: [...document.querySelectorAll('h1,h2,h3')].map(h => h.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 40),
      text: (document.querySelector('main')?.innerText || document.body?.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, 12000),
      farben: { flaechen: top(areas, 5), knoepfe: top(buttons, 3), texte: top(texts, 3), thema: meta('theme-color').slice(0, 30) },
      schriften: top(fonts, 3),
      links: [...new Map([...document.querySelectorAll('a[href]')].filter(a => /^https?:$/.test(a.protocol) && a.hostname.replace(/^www\./, '') === host && !a.pathname.match(/\.(?:pdf|zip|jpe?g|png)$/i))
        .map(a => [a.origin + a.pathname, (a.innerText || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80)])).entries()].slice(0, 80).map(([url, text]) => ({ url, text })),
    };
  });
  if (!withPictures) return facts;

  // Pick the logo and the largest pictures, then photograph each one alone. A cookie notice above it does not matter.
  const picked = await page.evaluate(() => {
    const words = e => [e.id, e.className?.baseVal ?? e.className, e.alt, e.src?.startsWith('data:') ? '' : e.src, e.getAttribute('aria-label'), e.parentElement?.className?.baseVal ?? e.parentElement?.className].join(' ');
    const behind = element => {
      for (let e = element; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\(.*, 0(?:\.[0-4]\d*)?\)|transparent/.test(c)) return c; }
      return 'rgb(255, 255, 255)';
    };
    const score = e => {
      const box = e.getBoundingClientRect(), y = box.top + scrollY;
      if (box.width < 24 || box.height < 12 || box.width > 700 || y > 900) return 0;
      const home = e.closest('a')?.pathname;
      return (/logo|brand|wordmark/i.test(words(e)) ? 3 : 0) + (e.closest('header,nav') ? 2 : 0) + (home === '/' || /^\/[a-z]{2}\/?$/.test(home ?? '') ? 2 : 0) + (y < 160 ? 1 : 0);
    };
    const logo = [...document.querySelectorAll('img,svg')].map(e => [e, score(e)]).filter(([, s]) => s >= 3).sort((a, b) => b[1] - a[1])[0]?.[0];
    const describe = e => {
      const box = e.getBoundingClientRect();
      const common = { alt: (e.getAttribute('alt') || e.getAttribute('aria-label') || '').slice(0, 160), breite: Math.round(box.width), hoehe: Math.round(box.height), hinter: behind(e) };
      if (e.tagName.toLowerCase() === 'img') return { ...common, src: e.currentSrc || e.src };
      const copy = e.cloneNode(true);
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      for (const use of copy.querySelectorAll('use')) {
        const target = document.querySelector(use.getAttribute('href') || use.getAttribute('xlink:href') || 'none');
        if (target) copy.prepend(target.cloneNode(true));
      }
      return { ...common, svg: copy.outerHTML.slice(0, 200_000), farbe: getComputedStyle(e).color };
    };
    const seen = new Set();
    const pictures = [...document.querySelectorAll('img')].filter(e => {
      const box = e.getBoundingClientRect(), src = e.currentSrc || e.src;
      if (e === logo || !src || seen.has(src) || box.width < 180 || box.height < 130 || e.naturalWidth < 400 || /logo|badge|avatar|icon/i.test(words(e))) return false;
      seen.add(src);
      return true;
    }).sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height).slice(0, 4).map(describe);
    const icon = document.querySelector('link[rel~="apple-touch-icon"],link[rel~="icon"][type="image/svg+xml"],link[rel~="icon"]')?.href;
    return { logo: logo ? describe(logo) : icon ? { alt: '', src: icon, breite: 128, hoehe: 128, hinter: 'rgb(255, 255, 255)' } : null, bilder: pictures };
  });
  const alone = async (item, transparent) => {
    const sheet = await page.context().newPage();
    try {
      await sheet.setViewportSize({ width: 1000, height: 1000 });
      const width = transparent ? 800 : 900;
      await sheet.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}#b{display:inline-block;line-height:0;max-width:${width}px}#b>*{display:block;width:auto;height:auto;max-width:${width}px;max-height:900px}</style><div id="b"></div>`);
      const ready = await sheet.evaluate(async ({ item, width, transparent }) => {
        const box = document.getElementById('b');
        if (item.svg) {
          box.innerHTML = item.svg;
          box.style.color = item.farbe;
          const svg = box.firstElementChild;
          svg.style.width = width + 'px'; svg.style.height = 'auto';
          if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${item.breite} ${item.hoehe}`);
          return true;
        }
        const image = new Image();
        image.src = item.src;
        box.append(image);
        await Promise.race([image.decode(), new Promise((_, no) => setTimeout(no, 8000))]);
        if (transparent && /\.svg(?:$|\?)|image\/svg/.test(item.src)) image.style.width = width + 'px';
        return image.naturalWidth > 0;
      }, { item, width, transparent });
      if (!ready) return null;
      const bytes = await sheet.locator('#b').screenshot(transparent ? { type: 'png', omitBackground: true, timeout: 8000 } : { type: 'jpeg', quality: 82, timeout: 8000 });
      const box = await sheet.locator('#b').boundingBox();
      if (bytes.length > 900_000 || !box) return null;
      return { alt: item.alt, hinter: item.hinter, breite: Math.round(box.width), hoehe: Math.round(box.height), daten: `data:image/${transparent ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}` };
    } catch { return null; } finally { await sheet.close().catch(() => {}); }
  };
  const ansicht = await page.screenshot({ type: 'jpeg', quality: 55, timeout: 8000 }).then(b => 'data:image/jpeg;base64,' + b.toString('base64')).catch(() => null);
  const logo = picked.logo ? await alone(picked.logo, true) : null;
  const bilder = [];
  for (const item of picked.bilder) { const picture = await alone(item, false); if (picture) bilder.push(picture); }
  return { ...facts, ansicht, logo, bilder };
}
