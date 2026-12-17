// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type OpenAI from "openai";

type Nachricht = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/*
 * ABSCHLUSSRUNDE OHNE WERKZEUGE — DER VERLAUF MUSS DAZU PASSEN.
 *
 * Die Abschlussrunde schickt den bisherigen Verlauf ohne Werkzeugliste. Viele
 * Anbieter (Bedrock Converse, auch ueber LiteLLM) lehnen Werkzeugbloecke ohne
 * Werkzeugliste ab; der Proxy schreibt sie dann selbst als Text um, etwa
 * "[tool call tooluse_x: mcp_call({...})]". Das Modell sieht diese Zeilen als
 * Muster und setzt es fort: statt einer Antwort kommt ein weiterer
 * "Werkzeugaufruf" als Text, der nie ausgefuehrt wird. Im Benchmark stand genau
 * das als Endantwort da.
 *
 * Deshalb formulieren wir den Verlauf vor der Abschlussrunde selbst um, in
 * Worten, die nach Rueckblick klingen und nicht nach einem Format, das man
 * fortsetzen kann. Und was trotzdem nach einem Scheinaufruf aussieht, wird aus
 * der Antwort entfernt.
 */

const ERGEBNIS_MAX = 2_000;

function text(inhalt: unknown): string {
  if (typeof inhalt === "string") return inhalt;
  if (Array.isArray(inhalt)) {
    return inhalt
      .map((t) => (t && typeof t === "object" && "text" in t && typeof t.text === "string" ? t.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function kurz(s: string): string {
  return s.length <= ERGEBNIS_MAX ? s : `${s.slice(0, ERGEBNIS_MAX)} … (${s.length - ERGEBNIS_MAX} Zeichen gekürzt)`;
}

/** Werkzeugaufrufe und -ergebnisse als Rueckblick in Worten, ohne Aufruf-Syntax. */
export function verlaufOhneWerkzeugBloecke(verlauf: Nachricht[]): Nachricht[] {
  const namen = new Map<string, string>();
  const raus: Nachricht[] = [];
  for (const m of verlauf) {
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const benutzt = m.tool_calls.map((t) => {
        const name = "function" in t && t.function ? t.function.name : "Werkzeug";
        namen.set(t.id, name);
        return name;
      });
      const vorher = text(m.content).trim();
      raus.push({
        role: "assistant",
        content: [vorher, `(Rückblick: ich habe hier ${benutzt.join(", ")} benutzt.)`].filter(Boolean).join("\n"),
      });
      continue;
    }
    if (m.role === "tool") {
      const name = namen.get(m.tool_call_id) ?? "Werkzeug";
      raus.push({ role: "user", content: `(Rückblick: Ergebnis von ${name}:)\n${kurz(text(m.content))}` });
      continue;
    }
    raus.push(m);
  }
  return raus;
}

/**
 * Entfernt Scheinaufrufe ("[tool call …]", "[tool result for …]") aus einer
 * Antwort. Ein nicht geschlossener Scheinaufruf reicht bis zum Ende.
 */
export function ohneScheinaufrufe(antwort: string): string {
  let rest = antwort;
  const muster = /\[tool (?:call|result for)\b/;
  for (let m = muster.exec(rest); m; m = muster.exec(rest)) {
    const ab = m.index;
    const zu = rest.indexOf(")]", ab);
    const ende = rest.indexOf("]", ab);
    const bis = zu >= 0 ? zu + 2 : ende >= 0 && rest.startsWith("[tool result for", ab) ? ende + 1 : rest.length;
    rest = rest.slice(0, ab) + rest.slice(bis);
  }
  return rest.replace(/\n{3,}/g, "\n\n").trim();
}
