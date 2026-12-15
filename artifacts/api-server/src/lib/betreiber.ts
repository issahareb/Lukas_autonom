/**
 * Name des Betreibers in Lukas' Prompts.
 *
 * Lukas wurde fuer einen Betreiber geschrieben; seine Prompts nennen ihn beim
 * Namen. Wer Lukas selbst betreibt, setzt LUKAS_OWNER_NAME. Ohne Angabe bleibt
 * jeder Prompt Zeichen fuer Zeichen unveraendert (stabiler Prompt-Cache).
 * Werkzeugnamen wie melde_dich_bei_issa bleiben bewusst gleich: sie sind
 * Schnittstelle, kein Anzeigetext.
 */
const STANDARD = "Issa";

export function betreiberName(): string {
  const name = process.env.LUKAS_OWNER_NAME?.trim();
  return name && /^\p{L}[\p{L} .'-]{0,40}$/u.test(name) ? name : STANDARD;
}

/** Deutscher Genitiv: "Issas", aber "Hans'" bei s/ß/x/z am Ende. */
function genitiv(name: string): string {
  return /[sßxz]$/i.test(name) ? `${name}'` : `${name}s`;
}

export function mitBetreiber(text: string): string {
  const name = betreiberName();
  if (name === STANDARD) return text;
  return text
    .replace(/\bISSA(S?)\b/g, (_, s: string) => (s ? genitiv(name) : name).toUpperCase())
    .replace(/\bIssa(s?)\b/g, (_, s: string) => (s ? genitiv(name) : name));
}
