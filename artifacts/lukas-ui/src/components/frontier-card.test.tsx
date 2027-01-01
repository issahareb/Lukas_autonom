// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import { serverMock } from "@/test/mock-server";
import { FrontierCard, frontierQuestion, type FrontierQuestion } from "./frontier-card";

const question: FrontierQuestion = {
  id: "c1", grund: "schwer", bisher: "GPT-6.1 Terra", status: "offen",
  modelle: [{ spec: "openai:gpt-6.3-astra", name: "GPT-6.3 Astra" }, { spec: "anthropic:claude-opus-5-6", name: "Claude Opus 5.6" }],
};

it("asks in plain words, without a price comparison, and sends the chosen model with one click", async () => {
  const calls = serverMock(() => ({ body: { karte: { ...question, status: "erlaubt", modell: "anthropic:claude-opus-5-6" } } })), decided = vi.fn();
  render(<FrontierCard frage={question} conversationId={7} onEntschieden={decided} />);
  expect(screen.getByRole("heading")).toHaveTextContent("Darf ich dafür ein Spitzenmodell nutzen?");
  expect(screen.getByRole("radio", { name: /GPT-6.3 Astra.*Empfohlen/ })).toBeChecked();
  expect(screen.queryByText(/so viel wie|Kostet mehr/)).not.toBeInTheDocument();
  expect(screen.getByText(/zwei Minuten nicht antwortest, mache ich mit GPT-6.1 Terra weiter/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: /Claude Opus 5.6/ }));
  await userEvent.click(screen.getByRole("button", { name: "Für diese Aufgabe erlauben" }));
  await waitFor(() => expect(decided).toHaveBeenCalledWith(expect.objectContaining({ status: "erlaubt", modell: "anthropic:claude-opus-5-6" })));
  expect(calls).toEqual([{ methode: "POST", pfad: "/anthropic/conversations/7/frontier", body: { karte: "c1", erlauben: true, sprache: "de", modell: "anthropic:claude-opus-5-6" } }]);
});
it("declines without naming a model and says who goes on", async () => {
  const calls = serverMock(() => ({ body: { karte: null } })), decided = vi.fn();
  const { rerender } = render(<FrontierCard frage={question} conversationId={7} onEntschieden={decided} />);
  await userEvent.click(screen.getByRole("button", { name: "Ablehnen" }));
  await waitFor(() => expect(decided).toHaveBeenCalled());
  expect(calls[0].body).toEqual({ karte: "c1", erlauben: false, sprache: "de" });
  rerender(<FrontierCard frage={decided.mock.calls[0][0]} conversationId={7} onEntschieden={decided} />);
  expect(screen.getByRole("status")).toHaveTextContent("Ich mache mit GPT-6.1 Terra weiter.");
  expect(screen.queryByRole("button")).toBeNull();
});
it("keeps the buttons after a refused request and while the normal model already works", async () => {
  serverMock(() => ({ status: 409, body: { error: "Diese Frage ist nicht mehr offen." } }));
  render(<FrontierCard frage={{ ...question, status: "weiter" }} conversationId={7} onEntschieden={vi.fn()} />);
  expect(screen.getByText("Ich arbeite schon mit GPT-6.1 Terra. Du kannst noch wechseln.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Für diese Aufgabe erlauben" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Diese Frage ist nicht mehr offen.");
});
it("speaks English and ignores malformed data", () => {
  render(<LanguageProvider start="en"><FrontierCard frage={{ ...question, grund: "fehlrunden" }} conversationId={7} onEntschieden={vi.fn()} /></LanguageProvider>);
  expect(screen.getByRole("heading")).toHaveTextContent("I am stuck with GPT-6.1 Terra. May I use a frontier model?");
  expect(frontierQuestion({ ...question, modelle: [] })).toBeNull();
  expect(frontierQuestion("x")).toBeNull();
});

it("keeps a form grant separate from model choice and submission", async () => {
  const card:FrontierQuestion={id:"f1",grund:"form-fill",status:"offen",modelle:[],bisher:"forms.example",
    bis:new Date(Date.now()+90_000).toISOString()};
  expect(frontierQuestion(card)).toEqual(card);
  expect(frontierQuestion({...card,bis:undefined})).toBeNull();
  const calls=serverMock(()=>({body:{karte:{...card,status:"erlaubt"}}}));
  render(<FrontierCard frage={card} conversationId={3} onEntschieden={vi.fn()} />);
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByRole("button",{name:"Einmal absenden"})).toBeNull();
  await userEvent.click(screen.getByRole("button",{name:"Einmal ausfüllen"}));
  await waitFor(()=>expect(calls).toHaveLength(1));
  expect(calls[0].body).toMatchObject({karte:"f1",erlauben:true,modell:"fill:f1"});
});

it("never authorizes live entry with a model choice or a submit grant", async () => {
  const card:FrontierQuestion={id:"f2",grund:"form-live",status:"offen",modelle:[],bisher:"forms.example",
    bis:new Date(Date.now()+90_000).toISOString()};
  const calls=serverMock(()=>({body:{karte:{...card,status:"erlaubt"}}}));
  render(<FrontierCard frage={card} conversationId={9} onEntschieden={vi.fn()} />);
  expect(screen.getByText(/schon bei der Eingabe speichern/)).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Einmal absenden"})).toBeNull();
  await userEvent.click(screen.getByRole("button",{name:"Einmal ausfüllen"}));
  await waitFor(()=>expect(calls).toHaveLength(1));
  expect(calls[0].body).toMatchObject({karte:"f2",erlauben:true,modell:"live:f2"});
});
