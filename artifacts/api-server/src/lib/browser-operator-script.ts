// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Use a persistent Playwright context for interactive sites. The browser volume keeps
 * cookies and login state between runs. Resolve credential placeholders in the container
 * so the plan and the per-step report do not contain the supplied password.
 */
export const BROWSER_OPERATOR_SCRIPT = String.raw`
const { chromium } = require('playwright');
const fs = require('fs');

const profil = process.argv[2] || 'standard';
const plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));

// Leave unresolved placeholders visible so missing credentials cause a visible failure.
function fuelle(text) {
  if (typeof text !== 'string') return text;
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (ganz, name) => {
    const wert = process.env['LUKAS_WEB_' + name];
    return wert === undefined ? ganz : wert;
  });
}

// Try a CSS selector before falling back to visible text.
async function ziel(page, wahl) {
  if (typeof wahl !== 'string' || !wahl.trim()) throw new Error('Elementauswahl fehlt.');
  // Keep strict locators through dispatch, even if the DOM changes after count().
  const locator = page.locator(wahl);
  const matches = await locator.count().catch(() => 0);
  if (matches > 1) throw new Error('Mehrere Treffer. Ziel eindeutig auswählen.');
  if (matches || wahl.startsWith('text=') || wahl.startsWith('//')) return locator;
  const text = page.getByText(wahl, { exact: false });
  if (await text.count() > 1) throw new Error('Mehrere Treffer. Ziel eindeutig auswählen.');
  return text;
}

(async () => {
  const verzeichnis = '/browser/profile/' + profil.replace(/[^a-z0-9_-]/gi, '_');
  fs.mkdirSync(verzeichnis, { recursive: true });

  const ctx = await chromium.launchPersistentContext(verzeichnis, {
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    viewport: { width: 1440, height: 1000 },
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
    locale: 'de-DE',
  });
  const page = ctx.pages()[0] || (await ctx.newPage());

  const bericht = [];
  let abgebrochen = false;

  for (let i = 0; i < plan.length && !abgebrochen; i++) {
    const s = plan[i];
    const nummer = i + 1;
    try {
      switch (s.art) {
        case 'oeffne': {
          const antwort = await page.goto(fuelle(s.url), { waitUntil: 'domcontentloaded', timeout: 45000 });
          if (antwort && antwort.status() >= 400) throw new Error('HTTP ' + antwort.status());
          try { await page.waitForLoadState('networkidle', { timeout: 12000 }); } catch {}
          bericht.push({ nummer, art: s.art, ok: true, info: 'HTTP ' + (antwort ? antwort.status() : '?') + ' ' + page.url() });
          break;
        }
        case 'klicke': {
          const el = await ziel(page, s.wahl);
          await el.click({ timeout: s.timeout || 10000 });
          try { await page.waitForLoadState('networkidle', { timeout: 8000 }); } catch {}
          bericht.push({ nummer, art: s.art, ok: true, info: 'geklickt: ' + s.wahl });
          break;
        }
        case 'tippe': {
          const el = await ziel(page, s.wahl);
          await el.fill(fuelle(s.text), { timeout: s.timeout || 10000 });
          // Never log values entered into a field.
          bericht.push({ nummer, art: s.art, ok: true, info: 'ausgefüllt: ' + s.wahl });
          break;
        }
        case 'taste': {
          await page.keyboard.press(s.taste || 'Enter');
          try { await page.waitForLoadState('networkidle', { timeout: 8000 }); } catch {}
          bericht.push({ nummer, art: s.art, ok: true, info: 'Taste ' + (s.taste || 'Enter') });
          break;
        }
        case 'waehle': {
          const el = await ziel(page, s.wahl);
          await el.selectOption(fuelle(s.wert), { timeout: 10000 });
          bericht.push({ nummer, art: s.art, ok: true, info: 'gewählt: ' + s.wert });
          break;
        }
        case 'lade_hoch': {
          const el = await ziel(page, s.wahl);
          await el.setInputFiles(s.datei, { timeout: 30000 });
          bericht.push({ nummer, art: s.art, ok: true, info: 'Datei gesetzt: ' + s.datei });
          break;
        }
        case 'scrolle': {
          const wie = Number(s.anzahl || 3);
          for (let k = 0; k < wie; k++) {
            await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.9));
            await page.waitForTimeout(350);
          }
          bericht.push({ nummer, art: s.art, ok: true, info: wie + '× gescrollt' });
          break;
        }
        case 'warte': {
          if (s.wahl) {
            await (await ziel(page, s.wahl)).waitFor({ state: 'visible', timeout: s.timeout || 20000 });
            bericht.push({ nummer, art: s.art, ok: true, info: 'sichtbar: ' + s.wahl });
          } else {
            await page.waitForTimeout(Math.min(Number(s.ms || 1000), 15000));
            bericht.push({ nummer, art: s.art, ok: true, info: 'gewartet' });
          }
          break;
        }
        default:
          abgebrochen = true;
          bericht.push({ nummer, art: s.art, ok: false, info: 'unbekannter Schritt' });
      }
    } catch (err) {
      const grund = String((err && err.message) || err).split('\n')[0].slice(0, 200);
      bericht.push({ nummer, art: s.art, ok: false, info: grund });
      // After a failure the page may no longer match the assumptions of the next step.
      abgebrochen = true;
    }
  }

  const daten = await page.evaluate(() => {
    for (const weg of document.querySelectorAll('script,style,noscript,svg')) weg.remove();
    const text = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    const felder = [...document.querySelectorAll('input,textarea,select,button,[role=button]')]
      .filter((e) => e.offsetParent !== null)
      .slice(0, 60)
      .map((e) => {
        const art = e.tagName.toLowerCase() + (e.type ? ':' + e.type : '');
        const name = e.name || e.id || e.getAttribute('aria-label') || (e.innerText || '').trim().slice(0, 40);
        return art + ' ' + (name || '(ohne Namen)');
      });
    return { titel: document.title, text, felder };
  });

  // A medium-quality JPEG captures overlays and validation errors at a lower cost than PNG.
  let bild = null;
  let maskierung = null;
  if (plan.some((s) => s.art === 'oeffne' || s.art === 'klicke' || s.art === 'tippe') || plan.length === 0) {
    try {
      // Clear password fields for the screenshot and restore them before the form is submitted.
      maskierung = await page.evaluate(() => {
        const felder = [...document.querySelectorAll('input')].filter(
          (e) =>
            e.type === 'password' ||
            /pass|pwd|kennwort|secret/i.test(e.name + ' ' + e.id + ' ' + (e.autocomplete || '')),
        );
        const gemerkt = felder.map((e) => e.value);
        for (const e of felder) e.value = '';
        window.__lukasGemerkt = gemerkt;
        // Report the state after clearing. A field count alone cannot show whether masking worked.
        return { gefunden: felder.length, restInhalt: felder.map((e) => e.value).join("") };
      });

      const puffer = await page.screenshot({ type: 'jpeg', quality: 55, fullPage: false });

      if (maskierung.gefunden > 0) {
        await page.evaluate(() => {
          const felder = [...document.querySelectorAll('input')].filter(
            (e) =>
              e.type === 'password' ||
              /pass|pwd|kennwort|secret/i.test(e.name + ' ' + e.id + ' ' + (e.autocomplete || '')),
          );
          const gemerkt = window.__lukasGemerkt || [];
          felder.forEach((e, i) => { e.value = gemerkt[i] ?? e.value; });
          delete window.__lukasGemerkt;
        });
      }
      bild = puffer.toString('base64');
    } catch (err) {
      bild = null;
    }
  }

  console.log(JSON.stringify({
    ok: !abgebrochen,
    bild,
    // Record evidence of the masking state at capture time.
    maskierung: typeof maskierung === "undefined" ? null : maskierung,
    url: page.url(),
    titel: daten.titel,
    schritte: bericht,
    felder: daten.felder,
    text: daten.text.slice(0, 12000),
  }));

  await ctx.close();
})().catch((err) => {
  console.log(JSON.stringify({ ok: false, fehler: String((err && err.message) || err) }));
  process.exit(0);
});
`;
