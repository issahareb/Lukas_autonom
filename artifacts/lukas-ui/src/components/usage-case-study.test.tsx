// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe,it,expect,vi} from 'vitest';
import UsageCaseStudy from './usage-case-study';
const report={stand:'2026-11-14T12:00:00Z',nachweis:{sha256:'abc123'},methodik:{grenzen:['VPS noch nicht zentral erfasst.']},aktuell:{zeitraum:{von:'2026-11-07',bis:'2026-11-13'},abdeckung:{aufrufe:9,gemessen:8,ohneMesswert:1,abgenommen:2,auftraege:3,nurBeleg:0},bereiche:[{kanal:'chat',aufgabenart:'coding',model:'test-model',phase:'fallback',aufrufe:9,gesamt:1234,ohneMesswert:1}]},vorher:{zeitraum:{von:'2026-10-31',bis:'2026-11-06'}},vergleich:[{key:'test',kanal:'chat',aufgabenart:'coding',fall:'fix-1',bewertung:'nicht_belastbar',aenderungProzent:null,gruende:['Fehlende Abnahme.'],aktuell:{tokensJeErfolg:null},vorher:{tokensJeErfolg:1000}}],abgleich:{aktuell:{passt:false,differenz:100},vorher:{passt:true,differenz:0}}};
describe("Token Case Study",()=>{
 it("shows limits and lack of decrease instead of an invented saving",async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(report)));render(<UsageCaseStudy/>);
  expect(await screen.findByText(/Noch nicht belastbar/)).toBeInTheDocument();expect(screen.getByText('Fehlende Abnahme.')).toBeInTheDocument();
  expect(screen.getByText(/8 von 9 Aufrufen/)).toBeInTheDocument();expect(screen.getByText(/Kosten sind unbekannt/)).toBeInTheDocument();
  await userEvent.click(screen.getByText('Verbrauch nach Aufgabenart und Phase'));expect(screen.getByText('test-model · fallback')).toBeInTheDocument();
 });
 it("Passes historical date limits and keeps the old report in case of errors",async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json(report)).mockResolvedValue(new Response('',{status:503}));vi.stubGlobal('fetch',fetch);localStorage.setItem('lukas_token','test');
  render(<UsageCaseStudy/>);await screen.findByText(/Noch nicht belastbar/);
  await userEvent.type(screen.getByLabelText('Fallstudie von'),'2026-10-24');await userEvent.type(screen.getByLabelText('Fallstudie bis'),'2026-11-06');await userEvent.click(screen.getByRole('button',{name:'Vergleichen'}));
  await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('vorherigen Werte'));
  expect(fetch.mock.calls[1][0]).toBe('/api/lukas/verbrauch/fallstudie?von=2026-10-24&bis=2026-11-06');expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer test');
  expect(screen.getByText(/Noch nicht belastbar/)).toBeInTheDocument();
 });
});

it("explains incomplete evidence in English without translating case identifiers",async()=>{
  localStorage.setItem("lukas_sprache","en");
  const data={...report,vergleich:[{...report.vergleich[0],gruende:["Laufender UTC-Tag im Vergleich."]}]};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json(data)));
  render(<UsageCaseStudy/>);
  expect(await screen.findByText(/Insufficient evidence/)).toHaveTextContent("fix-1");
  expect(screen.getByText(/Complete token records for 8 of 9 calls/)).toBeInTheDocument();
  expect(screen.getByText(/Its cost is unknown/)).toBeInTheDocument();
  expect(screen.getByText(/includes the current UTC day/)).toBeInTheDocument();
  expect(screen.getByText(/Tokens per confirmed success/)).toHaveTextContent("1,000 → Unverified");
  expect(screen.getByText(/Record SHA-256/)).toHaveTextContent("abc123");
  expect(screen.getByLabelText("Comparison start")).toBeInTheDocument();
});

it("keeps reported amounts distinct from estimated prices, zero and missing evidence",async()=>{
  localStorage.setItem("lukas_sprache","de");
  const vorher = {tokensJeErfolg:1000,anbieterUsdJeErfolg:0,tokenUsdJeErfolg:0.0003515};
  const aktuell = {tokensJeErfolg:500,anbieterUsdJeErfolg:null,tokenUsdJeErfolg:0.003,suchUsdJeErfolg:0.01};
  const data = {...report,vergleich:[{...report.vergleich[0],vorher,aktuell}]};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json(data)));
  render(<UsageCaseStudy/>);
  expect(await screen.findByText(/Erfasste Modellkosten/)).toHaveTextContent(/0,00 → /);
  expect(screen.getByText(/Erfasste Suchgebühren/)).toHaveTextContent("0,01");
  expect(screen.getByText(/Geschätzte Tokenkosten/)).toHaveTextContent("0,0003515 → 0,003");
});
