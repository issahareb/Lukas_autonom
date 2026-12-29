// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Only local DOM fixtures. No remote shop, provider, form submission or network fallback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine } from './engine.mjs';

const origin = 'https://store.example';
const card = { wert: '4242424242424242', cent: 2495, waehrung: 'EUR', domain: 'store.example', rahmen: true };
const password = { wert: 'DUMMY-SECRET', domain: 'store.example', passwort: true };
const open = (url = origin) => ({ art: 'oeffne', url });
const fill = name => ({ art: 'tippe', wahl: '#field', text: '{{' + name + '}}' });
const press = { art: 'taste', taste: 'Enter' };
const checkout = (price, change = '') => '<p id="total">' + price + '</p><input id="field" ' +
  'oninput="document.title=\'typed\';' + change + '" onkeydown="if(event.key===\'Enter\')document.title=\'confirmed\'">';
const amount = 'Gesamt 24,95 EUR';
const changed = "document.getElementById('total').textContent='Gesamt 49,90 EUR'";
const frame = '<iframe src="https://unrelated.example/"></iframe>';
const echo = '<output id="out"></output><input id="field" type="password" oninput="document.getElementById(\'out\').textContent=value">';

async function fixture(t, html, inner = '') {
  const dir = await mkdtemp(join(tmpdir(), 'wallet-offline-'));
  let context;
  const engine = createEngine(1, dir, async ctx => {
    context = ctx;
    await ctx.route('**/*', route => {
      const host = new URL(route.request().url()).hostname;
      if (!['store.example', 'unrelated.example'].includes(host)) return route.abort();
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: host === 'store.example' ? html : inner });
    });
  }, async url => assert.equal(new URL(url).hostname, 'store.example'));
  t.after(async () => { await engine.close(); await rm(dir, { recursive: true, force: true }); });
  const run = (tresor, ...schritte) => engine.run('operate', { sitzung: 'synthetic', tresor, schritte });
  const page = () => context.pages().at(-1);
  return { run, page };
}

for (const [label, price, block] of [
  ['single matching total', amount, false],
  ['different total', 'Gesamt 49,90 EUR', true],
  ['different currency', 'Gesamt 24,95 USD', true],
  ['subtotal differs from final total', 'Zwischensumme 24,95 EUR. Gesamt 49,90 EUR', true],
  ['non-price reference', 'Artikel 25. Gesamt 49,90 EUR', true],
]) test('wallet checkout: ' + label, async t => {
  const { run, page } = await fixture(t, checkout(price));
  const entry = label === 'non-price reference' ? { ...card, cent: 2500 } : card;
  const r = await run({ KARTE_NUMMER: entry }, open(), fill('KARTE_NUMMER'));
  assert.equal(r.schritte?.[0]?.ok, true);
  assert.equal(await page().title() === 'typed', !block, 'Unexpected field write decision');
  assert.equal(r.ok, !block);
});

for (const split of [false, true]) test('wallet: changed amount before Enter, ' + (split ? 'next plan' : 'same plan'), async t => {
  const { run, page } = await fixture(t, checkout(amount, changed));
  const r = await run({ KARTE_NUMMER: card }, open(), fill('KARTE_NUMMER'), ...(split ? [] : [press]));
  assert.equal(r.schritte?.[1]?.ok, true, 'fixture must initially match');
  const end = split ? await run({}, press) : r;
  assert.notEqual(await page().title(), 'confirmed', 'changed total must stop the local event');
  assert.equal(end.ok, false);
});

for (const [name, entry] of [['PASSWORT', password], ['KARTE_NUMMER', card]]) {
  test('wallet: no ' + name + ' in an unapproved frame', async t => {
    const { run, page } = await fixture(t, '<p>' + amount + '</p>' + frame, echo);
    const r = await run({ [name]: entry }, open(), fill(name));
    const child = page().frames().find(f => f.url() === 'https://unrelated.example/');
    assert.ok(child);
    assert.ok((await child.locator('#field').inputValue()).length === 0, 'foreign field must stay empty');
    assert.equal(r.ok, false);
  });
}

for (const [name, entry] of [
  ['PASSWORT', password],
  ['KARTE_PRUEFZIFFER', { ...card, wert: '731' }],
  ['ADRESSE_STRASSE', { wert: 'Fixture Street 88', offen: true }],
]) test('wallet: no reflected ' + name + ' in model output', async t => {
  const html = name === 'PASSWORT' ? echo : echo.replace('type="password"', 'type="text"');
  const { run, page } = await fixture(t, '<p>' + amount + '</p>' + html);
  const r = await run({ [name]: entry }, open(), fill(name));
  assert.equal(r.ok, true);
  assert.ok((await page().locator('#out').textContent()) === entry.wert, 'fixture did not reflect the field');
  const { bild, ...data } = r;
  assert.ok(!JSON.stringify(data).includes(entry.wert), 'sensitive fixture text returned');
  assert.ok(!bild, 'sensitive session returned a screenshot');
});
