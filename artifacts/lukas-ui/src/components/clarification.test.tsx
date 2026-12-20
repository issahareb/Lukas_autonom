// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect,it,vi} from 'vitest';
import { SprachProvider as LanguageProvider } from "@/lib/i18n";
import {RueckfrageFenster as ClarificationWindow,rueckfrageAus as clarificationOff,type Rueckfrage as Clarification} from './clarification';
const question:Clarification={surface:'lukas-rueckfrage',id:'q',conversationId:9,fragen:[{frage:'Welcher Termin?',optionen:['Montag','Dienstag']}]};
it("retains responses after closing and after a broadcast problem",async()=>{
  const user=userEvent.setup(),send=vi.fn().mockResolvedValue(false);render(<ClarificationWindow frage={question} busy={false} antworten={send}/>);
  await user.type(screen.getByRole('textbox'), 'Mittwoch');await user.click(screen.getByRole('button',{name:'Später'}));
  expect(screen.queryByRole('dialog')).toBeNull();await user.click(screen.getByRole('button',{name:'Rückfrage beantworten'}));
  expect(screen.getByRole('textbox')).toHaveValue('Mittwoch');await user.click(screen.getByRole('button',{name:'Antwort senden'}));
  await screen.findByRole('alert');expect(screen.getByRole('textbox')).toHaveValue('Mittwoch');
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toBe('Antwort auf deine Rückfrage:\n1. Antwort: Mittwoch');
  expect(send.mock.calls[0][0]).not.toContain('Welcher Termin?');
});
it("sends an English follow-up without inserting the original question", async () => {
  const send = vi.fn(async (_text: string) => true);
  const user = userEvent.setup();
  render(<LanguageProvider start="en"><ClarificationWindow frage={{ ...question, id: "english" }} busy={false} antworten={send} /></LanguageProvider>);
  await user.type(screen.getByRole("textbox"), "Wednesday");
  await user.click(screen.getByRole("button", { name: "Send reply" }));
  await waitFor(() => expect(send).toHaveBeenCalledWith("Answer to your follow-up question\n1. Wednesday"));
});
it("accepts only successful structured questions of active conversation",()=>{
  const step={tool:'frage_betreiber',input:'{}',ok:true,result:JSON.stringify(question),ms:1};
  expect(clarificationOff([step],9)?.id).toBe('q');expect(clarificationOff([step],10)).toBeNull();
  expect(clarificationOff([{...step,ok:false}],9)).toBeNull();
  expect(clarificationOff([{...step,tool:'fetch_url'}],9)).toBeNull();
  expect(clarificationOff([{...step,result:'Was möchtest du?'}],9)).toBeNull();
});
