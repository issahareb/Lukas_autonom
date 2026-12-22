// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libAskOperatorMessages as localizedCopy } from "../locales/de";
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const text = z.string().trim().min(1).max(160);
const questionSchema = z.object({
  frage: z.string().trim().min(3).max(500),
  // Plain strings are the older form. Saved conversations still contain it.
  optionen: z.array(z.union([text, z.object({ text, erklaerung: z.string().trim().max(200).optional() })])).min(2).max(4).optional(),
  empfohlen: z.number().int().min(1).max(4).optional(),
  mehrfach: z.boolean().optional(),
}).refine(f => !f.empfohlen || f.empfohlen <= (f.optionen?.length ?? 0));
const schema = z.object({ fragen: z.array(questionSchema).min(1).max(3) });
/** Ordinary decisions only. Credentials belong in the dedicated access UI. */
export function askOperator(input: unknown, conversationId?: number, byTelephone = false): string {
  const parsed = schema.parse(input);
  if (parsed.fragen.some(f => /passw[oö]rt|api[ -]?(?:key|schl[uü]ssel)|zugangscode|private[ -]?key|geheimschl[uü]ssel/i.test(f.frage))) {
    throw new Error(localizedCopy.questionOperatorRequestAccessDataNotQuery);
  }
  if (!Number.isSafeInteger(conversationId) || conversationId! <= 0) throw new Error(localizedCopy.questionOperatorQuestionsRequirePrivateConversationUse);
  if (byTelephone) return localizedCopy.questionOperatorAskInterlocutorVerballyWaitTheir(`${parsed.fragen.map(f => f.frage).join(' ')}`);
  const result = JSON.stringify({ surface: 'lukas-rueckfrage', id: randomUUID(), conversationId,
    fragen: parsed.fragen, hinweis: localizedCopy.hinweisInputWindowAppearsDashboardWait });
  // Persisted tool steps are bounded to 4,000 characters. Never let that
  // truncation turn a successful question into invalid, invisible JSON.
  if (result.length > 3900) throw new Error(localizedCopy.questionOperatorPleaseShortenQuestionsOptionsSo);
  return result;
}


type ChatMessage = { role: string; content: string; steps?: unknown };
/** Read only our successful, scoped question tool output; never ordinary fetched text. */
export function savedClarification(message: ChatMessage, conversationId: number) {
  if (message.role !== 'assistant' || !Array.isArray(message.steps)) return null;
  for (const step of [...message.steps].reverse()) {
    if (!step?.ok || !['frage_betreiber', 'mcp_call'].includes(step.tool) || typeof step.result !== 'string' || step.result.length > 4000) continue;
    try {
      const result = JSON.parse(step.result);
      if (result.surface !== 'lukas-rueckfrage' || result.conversationId !== conversationId || typeof result.id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(result.id)) continue;
      const parsed = schema.safeParse(result);
      if (parsed.success) return { id: result.id as string, fragen: parsed.data.fragen };
    } catch { /* Unstructured tool output is not a question. */ }
  }
  return null;
}
/** Questions remain assistant context. Only the selected/typed answers are user text. */
export function withClarificationContext(message: ChatMessage, conversationId: number): string {
  const question = savedClarification(message, conversationId);
  return question ? message.content + localizedCopy.withClarificationContextMyQueryPreviouslyAskedInput + JSON.stringify(question) : message.content;
}
/** Keep task-specific tools and routing when a scoped question is answered. */
export function clarificationRoutingText(history: ChatMessage[], content: string, conversationId: number): string {
  const previous = history.slice(0, -1);
  let assistantIndex = previous.length - 1;
  while (assistantIndex >= 0 && previous[assistantIndex].role !== 'assistant') assistantIndex--;
  if (assistantIndex < 0) return content;
  const question = savedClarification(previous[assistantIndex], conversationId);
  // Match the dashboard's two reply headers only after checking the stored
  // question and conversation scope. Keep previous German chat history valid.
  if (!question || !(content.startsWith(localizedCopy.clarificationHeading) ||
      content.startsWith('Answer to your follow-up question\n'))) return content;
  return previous.slice(0, assistantIndex).reverse().find(m => m.role === 'user')?.content || content;
}

// Preserve the existing module API for consumers.
export { askOperator as frageBetreiber };
export { savedClarification as gespeicherteRueckfrage };
export { withClarificationContext as mitRueckfrageKontext };
export { clarificationRoutingText as rueckfrageRoutingText };
