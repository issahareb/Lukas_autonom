// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Token-Stream der Anbieter.
 *
 * Der Chat soll die Antwort entstehen lassen statt sie am Stueck zu zeigen,
 * und den Denkweg sichtbar machen, wo der Anbieter ihn liefert (OpenAI:
 * Reasoning-Zusammenfassung, OpenRouter/DeepSeek: reasoning). Gestreamt wird
 * nur, wenn ein Aufrufer onDelta mitgibt; alle anderen Wege (Telefon,
 * Benchmarks, Hintergrundarbeit) bleiben beim bisherigen Einzelaufruf.
 *
 * Die Helfer hier setzen aus dem Stream dasselbe Ergebnis zusammen, das der
 * Einzelaufruf liefern wuerde: Text, Werkzeugaufrufe, Verbrauch.
 */

export type StromDelta = { art: "text" | "denken"; text: string } | { art: "neu" };
export type OnDelta = (d: StromDelta) => void;

/** Liest Server-Sent Events: liefert je Ereignis Name und Datenzeile(n). */
export async function* sseEreignisse(body: ReadableStream<Uint8Array> | null): AsyncGenerator<{ event?: string; data: string }> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let puffer = "";
  let event: string | undefined;
  let daten: string[] = [];
  const raus = function* () {
    if (daten.length) yield { event, data: daten.join("\n") };
    event = undefined; daten = [];
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (value) puffer += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = puffer.indexOf("\n")) >= 0) {
      const zeile = puffer.slice(0, i).replace(/\r$/, "");
      puffer = puffer.slice(i + 1);
      if (zeile === "") { yield* raus(); continue; }
      if (zeile.startsWith(":")) continue;
      if (zeile.startsWith("event:")) event = zeile.slice(6).trim();
      else if (zeile.startsWith("data:")) daten.push(zeile.slice(5).replace(/^ /, ""));
    }
    if (done) break;
  }
  if (puffer.trim().startsWith("data:")) daten.push(puffer.trim().slice(5).trim());
  yield* raus();
}

/** Sicher weiterreichen: ein Fehler in der Anzeige darf den Modellaufruf nie kosten. */
export function sicher(onDelta: OnDelta | undefined): OnDelta {
  return (d) => { try { onDelta?.(d); } catch { /* Anzeige egal */ } };
}

export type ChatStromErgebnis = {
  id?: string;
  model?: string;
  content: string;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
  finishReason: string;
  usage?: any;
  reasoningDetails?: unknown[];
};

/**
 * OpenAI-kompatibles /chat/completions mit stream:true (OpenRouter, Ollama,
 * vLLM, Gemini-Kompatibilitaet). Werkzeugaufrufe kommen in Stuecken je Index.
 */
export async function leseChatStrom(body: ReadableStream<Uint8Array> | null, onDelta: OnDelta): Promise<ChatStromErgebnis> {
  const erg: ChatStromErgebnis = { content: "", toolCalls: [], finishReason: "stop" };
  const werkzeuge = new Map<number, { id: string; name: string; arguments: string }>();
  const denkweg: any[] = [];
  let done = false, finish = false, malformed = false;
  for await (const { data } of sseEreignisse(body)) {
    if (data === "[DONE]") { done = true; break; }
    let chunk: any;
    try { chunk = JSON.parse(data); } catch { malformed = true; continue; }
    if (chunk.error) throw new Error(`Stream: ${JSON.stringify(chunk.error).slice(0, 500)}`);
    if (chunk.id && !erg.id) erg.id = String(chunk.id);
    if (chunk.model && !erg.model) erg.model = String(chunk.model);
    // Some compatible endpoints split totals and cache details across events.
    // These are cumulative snapshots, never increments.
    if (chunk.usage) {
      const usage = erg.usage ??= {};
      for (const [k, v] of Object.entries(chunk.usage)) {
        if (v == null || k === "__proto__") continue;
        if (k.endsWith("_tokens_details") && typeof v === "object" && !Array.isArray(v)) {
          // A later partial snapshot may contain explicit null placeholders.
          const fields = Object.entries(v).filter(([key, value]) => key !== "__proto__" && value != null);
          usage[k] = { ...usage[k], ...Object.fromEntries(fields) };
        } else usage[k] = v;
      }
    }
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    if (typeof delta.content === "string" && delta.content) {
      erg.content += delta.content;
      onDelta({ art: "text", text: delta.content });
    }
    const denken = typeof delta.reasoning === "string" ? delta.reasoning : typeof delta.reasoning_content === "string" ? delta.reasoning_content : "";
    if (denken) onDelta({ art: "denken", text: denken });
    if (Array.isArray(delta.reasoning_details)) {
      for (const teil of delta.reasoning_details) fuegeDenkwegAn(denkweg, teil);
    }
    for (const tc of delta.tool_calls ?? []) {
      const idx = Number(tc.index ?? werkzeuge.size);
      const w = werkzeuge.get(idx) ?? { id: "", name: "", arguments: "" };
      if (tc.id) w.id = String(tc.id);
      if (tc.function?.name) w.name += String(tc.function.name);
      if (tc.function?.arguments) w.arguments += String(tc.function.arguments);
      werkzeuge.set(idx, w);
    }
    if (choice.finish_reason) { finish = true; erg.finishReason = String(choice.finish_reason); }
  }
  // A dropped tool fragment could otherwise turn missing arguments into {}.
  // Some compatible servers send a terminal choice instead of a DONE marker.
  if (werkzeuge.size && (malformed || (!finish && !done) ||
      (finish && !["stop", "tool_calls", "function_call"].includes(erg.finishReason)))) {
    throw new Error("Incomplete tool call stream");
  }
  erg.toolCalls = [...werkzeuge.entries()].sort((a, b) => a[0] - b[0]).map(([i, w]) => ({
    id: w.id || `tool_${Date.now()}_${i}`, name: w.name, arguments: w.arguments || "{}",
  })).filter((w) => w.name);
  if (denkweg.length) erg.reasoningDetails = denkweg;
  return erg;
}

/** Gestreamte reasoning_details (OpenRouter) zu ganzen Eintraegen zusammenfuegen. */
function fuegeDenkwegAn(liste: any[], teil: any): void {
  if (!teil || typeof teil !== "object") return;
  const letzter = liste[liste.length - 1];
  const gleich = letzter && letzter.type === teil.type && (letzter.index ?? null) === (teil.index ?? null) && (letzter.id ?? null) === (teil.id ?? letzter.id ?? null);
  if (!gleich) { liste.push({ ...teil }); return; }
  for (const feld of ["text", "summary", "data"]) {
    if (typeof teil[feld] === "string") letzter[feld] = (letzter[feld] ?? "") + teil[feld];
  }
  for (const [k, v] of Object.entries(teil)) if (!["text", "summary", "data"].includes(k) && v != null) letzter[k] = v;
}

export type AnthropicStromErgebnis = { id?: string; model?: string; content: any[]; stop_reason?: string; usage: any };

/** Anthropic /v1/messages mit stream:true zur gewohnten Antwortform zusammensetzen. */
export async function leseAnthropicStrom(body: ReadableStream<Uint8Array> | null, onDelta: OnDelta): Promise<AnthropicStromErgebnis> {
  const erg: AnthropicStromErgebnis = { content: [], usage: {} };
  const json: string[] = [];
  for await (const { event, data } of sseEreignisse(body)) {
    let e: any;
    try { e = JSON.parse(data); } catch { continue; }
    const typ = e.type ?? event;
    if (typ === "error") throw new Error(`Anthropic Stream: ${JSON.stringify(e.error ?? e).slice(0, 500)}`);
    if (typ === "message_start") {
      erg.id = e.message?.id; erg.model = e.message?.model;
      Object.assign(erg.usage, e.message?.usage ?? {});
    } else if (typ === "content_block_start") {
      erg.content[e.index] = { ...e.content_block };
      if (e.content_block?.type === "text") erg.content[e.index].text = e.content_block.text ?? "";
      json[e.index] = "";
    } else if (typ === "content_block_delta") {
      const block = erg.content[e.index];
      const d = e.delta ?? {};
      if (d.type === "text_delta" && block) {
        block.text = (block.text ?? "") + d.text;
        onDelta({ art: "text", text: d.text });
      } else if (d.type === "thinking_delta") {
        onDelta({ art: "denken", text: d.thinking });
      } else if (d.type === "input_json_delta") {
        json[e.index] = (json[e.index] ?? "") + (d.partial_json ?? "");
      }
    } else if (typ === "content_block_stop") {
      const block = erg.content[e.index];
      if (block?.type === "tool_use") {
        try { block.input = json[e.index] ? JSON.parse(json[e.index]) : (block.input ?? {}); } catch { block.input = {}; }
      }
    } else if (typ === "message_delta") {
      if (e.delta?.stop_reason) erg.stop_reason = e.delta.stop_reason;
      for (const [k, v] of Object.entries(e.usage ?? {})) if (v != null) erg.usage[k] = v;
    }
  }
  erg.content = erg.content.filter(Boolean);
  return erg;
}
