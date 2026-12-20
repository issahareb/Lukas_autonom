// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { db } from "@workspace/db";
import { smsNachrichten, telefonNummern } from "@workspace/db";
import { and, desc, eq, gte } from "drizzle-orm";
import { logger } from "./logger";

/*
 * SMS via ClickSend. Why not via Twilio, when the phone is hanging there: Operator has chosen
 * ClickSent. For the code it is just another endpoint anyway — the rules around it are the same and
 * are here, not with the provider. Three rules, and all three for one reason: a text message is gone
 * once it's gone. There's no picking it up and no waste bin. 1. Just real numbers in international
 * spelling. "0171 1234" is not an address, but a guess. 2. Anyone who is on the phone list as GREEND
 * will not get a text message either. It would be absurd to reject a number on the phone and then
 * text her. 3.Every message is logged, regardless of whether the operator typed it or Lukas phrased
 * it.
 */

const BASIS = "https://rest.clicksend.com/v3";

/*
 * How long the same message is considered a repeat attempt. Five minutes: long enough for each retry
 * a train generates (timeout, net break, a second attempt on the model), short enough that "I'm
 * right there" goes through later in the day.
 */
const IDEMPOTENZ_FENSTER_MS = 5 * 60 * 1000;

export type SmsErgebnis = {
  ok: boolean;
  status: string;
  nummer: string;
  segmente: number;
  preis?: string;
  fehler?: string;
  /** Wasn’t sent again because the same message was just coming out. */
  wiederholung?: boolean;
};

export function zugangVorhanden(): boolean {
  return Boolean(process.env.CLICKSEND_USERNAME?.trim() && process.env.CLICKSEND_API_KEY?.trim());
}

/** The sender that the recipient sees. Empty = the account number. */
function absender(): string | undefined {
  return process.env.CLICKSEND_ABSENDER?.trim() || undefined;
}

/**
 * You can write German numbers in everyday life with leading zero, which you can convert if you know
 * it's a German one, so it can only be done with expressive prefixes from the surrounding area.
 * Guesses would be the wrong service to the customer here: the SMS would go to someone.
 */
export function normalisiereNummer(roh: string): string | null {
  const knapp = String(roh ?? "").replace(/[\s/\-().]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(knapp)) return knapp;

  const land = process.env.LUKAS_LAENDERVORWAHL?.trim();
  if (land && /^0[1-9]\d{6,13}$/.test(knapp)) {
    return `${land}${knapp.slice(1)}`;
  }
  return null;
}

/*
 * The alphabet that makes a text "cheap" -- if the text fits in here, 160 characters go into a
 * message. A single character outside — an emoji, a typographical indent, a Word indent — will turn
 * the whole message to Unicode, and then it's 70.
 */
const GSM7 =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
  "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà" +
  "^{}\\[~]|€";

export function segmente(text: string): number {
  const unicode = [...text].some((z) => !GSM7.includes(z));
  const einzeln = unicode ? 70 : 160;
  const inKette = unicode ? 67 : 153;
  if (text.length <= einzeln) return 1;
  return Math.ceil(text.length / inKette);
}

export async function sendeSms(opts: {
  an: string;
  text: string;
  quelle?: "dashboard" | "lukas";
}): Promise<SmsErgebnis> {
  const text = String(opts.text ?? "").trim();
  const quelle = opts.quelle ?? "dashboard";

  if (!text) throw new Error("Ohne Text keine SMS.");
  if (text.length > 1200) {
    throw new Error(
      `Die Nachricht ist ${text.length} Zeichen lang. Ab etwa 1200 wird daraus eine teure ` +
        `Kette aus einem Dutzend Einzel-SMS — schreib es kürzer oder schick eine Mail.`,
    );
  }

  const nummer = normalisiereNummer(opts.an);
  if (!nummer) {
    throw new Error(
      `"${opts.an}" ist keine Nummer in internationaler Schreibweise (+49…). Ohne Ländervorwahl ` +
        `wird nicht geraten — die SMS ginge sonst an irgendwen.`,
    );
  }

  /*
   * The same message is not sent twice. The process that this is against: the text goes out, then
   * the connection breaks off, the call looks like it has failed, the agent tries again. The
   * recipient gets it double, she is paid twice — and none of it can be brought back. The
   * fingerprint is deliberately content (number + text + source) and not a key given by the caller:
   * the re-try comes from the model, and that cannot lead to a stable key. Too short and the
   * protection does not work; too long and "Am there" can not be sent twice on the same day.
   */
  const fingerabdruck = createHash("sha256")
    .update(`${nummer}\u0000${text}\u0000${quelle}`)
    .digest("hex")
    .slice(0, 32);
  const fensterBeginn = new Date(Date.now() - IDEMPOTENZ_FENSTER_MS);
  const [schonRaus] = await db
    .select()
    .from(smsNachrichten)
    .where(
      and(
        eq(smsNachrichten.fingerabdruck, fingerabdruck),
        gte(smsNachrichten.createdAt, fensterBeginn),
      ),
    )
    .limit(1);

  if (schonRaus) {
    logger.info(
      { nummer, fingerabdruck, id: schonRaus.id },
      "The same text message recently came out — not resent",
    );
    return {
      ok: true,
      nummer,
      status: schonRaus.status,
      segmente: 0,
      preis: schonRaus.preis ?? undefined,
      wiederholung: true,
    };
  }

  // Anyone who is rejected on the phone will not receive a text message.
  const [eintrag] = await db
    .select()
    .from(telefonNummern)
    .where(eq(telefonNummern.nummer, nummer))
    .limit(1);
  if (eintrag?.stufe === "gesperrt") {
    throw new Error(`${nummer} steht in der Telefonliste auf "gesperrt" — an die geht nichts raus.`);
  }

  if (!zugangVorhanden()) {
    throw new Error(
      "Für SMS fehlen die Zugangsdaten: CLICKSEND_USERNAME und CLICKSEND_API_KEY setzen " +
        "(optional CLICKSEND_ABSENDER als sichtbarer Absender).",
    );
  }

  const auth = Buffer.from(
    `${process.env.CLICKSEND_USERNAME!.trim()}:${process.env.CLICKSEND_API_KEY!.trim()}`,
  ).toString("base64");

  const [zeile] = await db
    .insert(smsNachrichten)
    /*
     * Die Zeile entsteht VOR dem Versand, mit Status "offen" — das war schon
     * so und ist genau richtig: damit wirkt der Fingerabdruck oben wie eine
     * Reservierung. Ein zweiter Anlauf findet die Zeile auch dann, wenn der
     * erste Versand noch unterwegs ist.
     */
    .values({ richtung: "raus", nummer, text, quelle, status: "offen", fingerabdruck })
    .returning();

  try {
    const antwort = await fetch(`${BASIS}/sms/send`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [
          {
            to: nummer,
            body: text,
            ...(absender() ? { from: absender() } : {}),
            source: "lukas",
            custom_string: `${quelle}-${zeile.id}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });

    const roh = await antwort.text();
    let daten: any = null;
    try {
      daten = JSON.parse(roh);
    } catch {
      /* Der Text unten reicht als Fehlerbild. */
    }

    const meldung = daten?.data?.messages?.[0];
    const status = String(meldung?.status ?? daten?.response_code ?? `HTTP ${antwort.status}`);
    const ok = antwort.ok && /success/i.test(status);

    await db
      .update(smsNachrichten)
      .set({
        status,
        anbieterId: meldung?.message_id ? String(meldung.message_id) : null,
        preis: meldung?.message_price != null ? String(meldung.message_price) : null,
        // Consciously, only the beginning: an error response can be long, and something readable
        // should appear in the line.
        fehler: ok ? null : roh.slice(0, 500),
      })
      .where(eq(smsNachrichten.id, zeile.id));

    // Intentionally without text and without access data in the protocol.
    logger.info({ nummer, status, quelle, segmente: segmente(text) }, "SMS sent");

    return {
      ok,
      status,
      nummer,
      segmente: segmente(text),
      preis: meldung?.message_price != null ? String(meldung.message_price) : undefined,
      fehler: ok ? undefined : (meldung?.status ?? roh.slice(0, 200)),
    };
  } catch (err) {
    const grund = err instanceof Error ? err.message : String(err);
    await db
      .update(smsNachrichten)
      .set({ status: "fehlgeschlagen", fehler: grund.slice(0, 500) })
      .where(eq(smsNachrichten.id, zeile.id));
    logger.warn({ nummer, err }, "SMS failed");
    throw new Error(`SMS an ${nummer} ging nicht raus: ${grund}`);
  }
}

export async function letzteSms(grenze = 50) {
  return db.select().from(smsNachrichten).orderBy(desc(smsNachrichten.createdAt)).limit(grenze);
}

/*
 * Incoming text messages. There hasn't been any before: someone responded to a text message, didn't
 * get it anywhere. For an agent who sends messages, that's half a line — he talks but doesn't
 * listen. ClickSend delivers incoming messages via webhook. The format is named differently
 * depending on the setting (from/originalenderid, body/message), so it is read tolerantly instead of
 * insisting on a field. WHO WRITS DECIDES NOTHING. The message is dropped and the operator is
 * reported — it doesn't release tools and releases anything, and the text message isn't
 * authenticated, the sender number claims the network, and anything else would be a way to control
 * Lukas from the outside.
 */
export type SmsEingang = {
  /**
   * The message was readable — the number and text are there. Consciously separate from `stored':
   * whether we could file it is a question to our database, not to the sender. If you put both in a
   * field, the operator will not report anything more in the event of a disruption – and the message
   * is then without a trace, even though it had arrived.
   */
  angenommen: boolean;
  gespeichert: boolean;
  nummer: string;
  text: string;
  stufe: string;
};

export async function nimmSmsEntgegen(roh: Record<string, unknown>): Promise<SmsEingang> {
  const wert = (...namen: string[]): string => {
    for (const n of namen) {
      const v = roh[n];
      if (typeof v === "string" && v.trim()) return v.trim();
      if (typeof v === "number") return String(v);
    }
    return "";
  };

  const rohNummer = wert("from", "originalsenderid", "sender", "msisdn");
  const text = wert("body", "message", "text").slice(0, 2000);
  const nummer = normalisiereNummer(rohNummer) ?? rohNummer;

  if (!text || !nummer) {
    logger.warn({ felder: Object.keys(roh) }, "Incoming SMS without number or text — discarded");
    return { angenommen: false, gespeichert: false, nummer, text, stufe: "unbekannt" };
  }

  /*
   * The same block list as on the phone. If you are rejected, Lukas should not reach by SMS -
   * otherwise the block would only be half the door.
   */
  let stufe = "oeffentlich";
  try {
    const [eintrag] = await db
      .select()
      .from(telefonNummern)
      .where(eq(telefonNummern.nummer, nummer.replace(/[^0-9]/g, "").replace(/^00/, "")))
      .limit(1);
    if (eintrag) stufe = eintrag.stufe;
  } catch (err) {
    logger.debug({ err }, "Stage of incoming number not determinable");
  }

  if (stufe === "gesperrt") {
    logger.info({ nummer }, "SMS from blocked number — filed but not reported");
  }

  /*
   * If the dropout fails, the message has arrived anyway, so the error is only recorded here and not
   * thrown: operator should see it, right then. A disruption in our database must not cause a
   * customer’s message to disappear silently – that would be the most expensive of all silent
   * errors.
   */
  let gespeichert = true;
  try {
    await db
      .insert(smsNachrichten)
      .values({ richtung: "rein", nummer, text, quelle: "antwort", status: "empfangen" });
  } catch (err) {
    gespeichert = false;
    logger.warn({ err, nummer }, "Incoming SMS not stored — still reported");
  }

  logger.info({ nummer, stufe, laenge: text.length, gespeichert }, "SMS received");
  return { angenommen: true, gespeichert, nummer, text, stufe };
}
