// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Werkzeugargumente gegen das angebotene Schema pruefen, bevor ein Werkzeug
 * laeuft. Was der Prompt verlangt ("nur die verlangten Felder", "Kennungen in
 * Kennungsfelder", "nur erlaubte Statuswerte"), erzwingt hier der Code:
 *
 *   - Felder, die das Schema nicht kennt, erreichen das Werkzeug nie. Sie
 *     werden entfernt und dem Modell genannt (nicht stillschweigend).
 *     Ausnahme: das Schema erlaubt ausdruecklich weitere Felder
 *     (additionalProperties: true oder ein Schema dafuer).
 *   - Pflichtfelder muessen da sein.
 *   - Werte mit enum muessen aus der Liste stammen.
 *   - Grundtypen (string, number, integer, boolean, array, object) stimmen.
 *   - Kennungsfelder (…_id, …_ref, …Id, …Ref) mit Typ string nehmen keine
 *     Namen: ein Wert mit Leerzeichen ist dort ein Fehler ("Max Muster" statt
 *     "EMP020"). Das Modell soll erst die Kennung nachschlagen.
 *
 * Geprueft wird die oberste Ebene und eine Ebene darunter (Objekte und
 * Elemente von Arrays), das deckt die Formulare der Werkzeuge ab. Fehler
 * nennen Feldnamen, nie Werte (die koennen vertraulich sein).
 */

type Schema = {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  enum?: unknown[];
  items?: Schema;
  additionalProperties?: boolean | Schema;
};

export type SchemaErgebnis = {
  /** Argumente, wie sie das Werkzeug bekommt (ohne unbekannte Felder). */
  input: Record<string, unknown>;
  /** Entfernte unbekannte Felder (Pfad), fuer den Hinweis ans Modell. */
  entfernt: string[];
  /** Harte Fehler: Werkzeug wird nicht ausgefuehrt. */
  fehler: string[];
};

const KENNUNG = /(_id|_ref|Id|Ref)$/;

function istObjekt(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function typPasst(wert: unknown, typ: string): boolean {
  switch (typ) {
    case "string": return typeof wert === "string";
    case "number": return typeof wert === "number" && Number.isFinite(wert);
    case "integer": return typeof wert === "number" && Number.isInteger(wert);
    case "boolean": return typeof wert === "boolean";
    case "array": return Array.isArray(wert);
    case "object": return istObjekt(wert);
    case "null": return wert === null;
    default: return true;
  }
}

/* Modelle schicken Zahlen und Wahrheitswerte oft als Text ("5", "true").
 * Das war bisher erlaubt (die Werkzeuge wandeln selbst um) und bleibt es:
 * eindeutige Texte werden umgewandelt statt abgelehnt. */
function wandle(wert: unknown, typen: string[]): unknown {
  if (typeof wert !== "string" || typen.includes("string")) return wert;
  const t = wert.trim();
  if ((typen.includes("integer") || typen.includes("number")) && /^-?\d+(\.\d+)?$/.test(t)) {
    const n = Number(t);
    if (typen.includes("number") || Number.isInteger(n)) return n;
  }
  if (typen.includes("boolean") && (t === "true" || t === "false")) return t === "true";
  return wert;
}

function pruefeWert(pfad: string, name: string, roh: unknown, schema: Schema, tiefe: number, e: SchemaErgebnis): unknown {
  const typen = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  const wert = wandle(roh, typen);
  if (typen.length && !typen.some((t) => typPasst(wert, t))) {
    e.fehler.push(`${pfad}: erwartet ${typen.join(" oder ")}`);
    return wert;
  }
  if (Array.isArray(schema.enum) && schema.enum.length && !schema.enum.some((x) => x === wert)) {
    e.fehler.push(`${pfad}: nur erlaubte Werte (${schema.enum.map((x) => JSON.stringify(x)).join(", ")})`);
    return wert;
  }
  if (KENNUNG.test(name) && typeof wert === "string" && /\s/.test(wert.trim())) {
    e.fehler.push(`${pfad}: erwartet eine Kennung, keinen Namen – Kennung erst mit einem Werkzeug nachschlagen`);
    return wert;
  }
  if (tiefe < 2 && istObjekt(wert) && schema.properties) return pruefeObjekt(pfad, wert, schema, tiefe + 1, e);
  if (tiefe < 2 && Array.isArray(wert) && schema.items) {
    return wert.map((x, i) => pruefeWert(`${pfad}[${i}]`, name, x, schema.items!, tiefe + 1, e));
  }
  return wert;
}

function pruefeObjekt(pfad: string, wert: Record<string, unknown>, schema: Schema, tiefe: number, e: SchemaErgebnis): Record<string, unknown> {
  const props = schema.properties ?? {};
  const offen = schema.additionalProperties === true || istObjekt(schema.additionalProperties);
  const aus: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(wert)) {
    const unter = pfad ? `${pfad}.${k}` : k;
    if (!(k in props)) {
      if (offen) aus[k] = v;
      else e.entfernt.push(unter);
      continue;
    }
    aus[k] = pruefeWert(unter, k, v, props[k], tiefe, e);
  }
  for (const k of schema.required ?? []) {
    if (!(k in wert) || wert[k] === undefined) e.fehler.push(`${pfad ? `${pfad}.` : ""}${k}: Pflichtfeld fehlt`);
  }
  return aus;
}

/**
 * Prueft Argumente gegen das Parameter-Schema eines Werkzeugs. Ohne
 * verwertbares Schema (keine oder leere properties) bleibt alles, wie es ist.
 */
export function pruefeArgumente(input: Record<string, unknown>, schema: unknown): SchemaErgebnis {
  const e: SchemaErgebnis = { input, entfernt: [], fehler: [] };
  // Leere properties gelten als "nicht beschrieben" (Platzhalter, lose
  // Fremdschemas), nicht als "keine Felder erlaubt".
  if (!istObjekt(schema) || !istObjekt(schema.properties) || Object.keys(schema.properties).length === 0) return e;
  e.input = pruefeObjekt("", input, schema as Schema, 0, e);
  return e;
}

/** Hinweistext fuer das Modell (Feldnamen, keine Werte). */
export function schemaHinweis(e: SchemaErgebnis): string | null {
  if (e.fehler.length) return `Fehler: Argumente passen nicht zum Werkzeug – ${e.fehler.slice(0, 6).join("; ")}. Nicht ausgeführt.`;
  if (e.entfernt.length) return `Hinweis: nicht verlangte Felder wurden nicht übergeben (${e.entfernt.slice(0, 8).join(", ")}). Setze nur Felder, die der Auftrag verlangt und das Werkzeug kennt.`;
  return null;
}
