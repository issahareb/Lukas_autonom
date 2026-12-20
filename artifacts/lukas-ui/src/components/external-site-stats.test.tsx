// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ExternalWebsiteStats from './external-site-stats';
const metrics={fetchedAt:'2026-10-15T20:00:00Z',rangeDays:30,summary:{sessions:9,pageviews:14},funnel:{formStartSessions:2,formSubmitSessions:1,bookings:10},clicks:[{target:'phone_header',clicks:5,sessions:3}]};
describe('External website metrics',()=>{
 it('separates stored requests from consenting sessions and does not equate them to delivered emails',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({...metrics,funnel:{...metrics.funnel,formSubmitSessions:5}}))));
  render(<ExternalWebsiteStats site='beispiel.de'/>);
  const requests=await screen.findByLabelText('Gespeicherte Anfragen');
  expect(within(requests).getByText('10')).toBeInTheDocument();
  expect(screen.getByText('Besuche mit erfolgreicher Sendung').parentElement).toHaveTextContent('5');
  expect(screen.queryByText('Formular gesendet')).not.toBeInTheDocument();
  expect(requests).toHaveTextContent('unabhängig von der Tracking-Einwilligung');
  expect(requests).toHaveTextContent('keine E-Mail-Zustellung');
  expect(screen.getByText(/kein Kalendermonat/)).toBeInTheDocument();
 });
 it('shows actual per-position counts and refetches the chosen period',async()=>{
  const fetch=vi.fn().mockImplementation(()=>Promise.resolve(new Response(JSON.stringify(metrics))));vi.stubGlobal('fetch',fetch);
  render(<ExternalWebsiteStats site='beispiel.de'/>);
  expect(await screen.findByText('Anruf · Header')).toBeInTheDocument();expect(screen.getByText('5')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Messzeitraum'),{target:{value:'7'}});
  await waitFor(()=>expect(fetch.mock.calls.at(-1)?.[0]).toContain('days=7'));
  expect(fetch.mock.calls.at(-1)?.[0]).toContain('site=beispiel.de');
 });
 it('labels form outcomes without inventing historical error counts',async()=>{
  const forms=['contact','anfrage','legacy'].map(kind=>({kind,starts:2,attempts:3,successes:1,errors:2,startedSessions:2,successSessions:1}));
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({...metrics,forms}))));
  render(<ExternalWebsiteStats site='beispiel.de'/>);
  expect(await screen.findByText('Kontaktformular')).toBeInTheDocument();
  expect(screen.getByText('anfrage')).toBeInTheDocument();
  const legacy=screen.getByText('Ältere Messung ohne Zuordnung').closest('tr');expect(legacy?.textContent).toContain('2–1–');
 });
 it('does not turn a connection error into zero visitors',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{}',{status:503})));
  render(<ExternalWebsiteStats site='beispiel.de'/>);expect(await screen.findByRole('alert')).toHaveTextContent('konnten nicht geladen');expect(screen.queryByText('0')).not.toBeInTheDocument();
 });
 it('distinguishes a valid empty period from an error',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({...metrics,clicks:[]}))));
  render(<ExternalWebsiteStats site='beispiel.de'/>);expect(await screen.findByText(/noch keine Buttonklicks/)).toBeInTheDocument();expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 });
});
