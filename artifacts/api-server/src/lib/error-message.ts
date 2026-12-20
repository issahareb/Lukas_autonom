// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What really went wrong — instead of "fetch failed." THE ANLASS is in Lukas' own answer: he
 * couldn't say "whether DNS, TLS, proxy, egress or control plane is affected" because he only had
 * "fetch failure." Node throws a TypeError: fetch failed in a failed fetch and hauls the real error
 * as a cause — getaddrinfo ENOTFOUND, ECONNREFUSED, a certificate error, a time limit. An agent who
 * reads "fetch failed" can do nothing but try again. An agent who reading "getaddrinfo ENOTFOUND
 * api.github.com" knows that a second attempt will not help. WHY THE WHOLE CHAIN and not just one
 * level: undici likes to pack several times. `fetch failed` -> `ConnectTimeoutError` -> 'ETIMEDOUT`
 * is not uncommon, and only the last level is the usable one.
 */

/** How deep the cause chain is tracked. There are no more than three levels. */
const MAX_TIEFE = 5;

/**
 * The error text and all the causes, as one line. Double levels drop out: undici likes to repeat the
 * same message two levels deep, and "fetch failed: fetch failed" doesn't help anyone.
 */
export function fehlerText(err: unknown): string {
  const teile: string[] = [];
  let aktuell: unknown = err;

  for (let i = 0; i < MAX_TIEFE && aktuell; i++) {
    const text =
      aktuell instanceof Error
        ? aktuell.message
        : typeof aktuell === "string"
          ? aktuell
          : "";
    const code = (aktuell as { code?: unknown })?.code;
    const mitCode = code && typeof code === "string" && !text.includes(code)
      ? `${text} (${code})`
      : text;

    const knapp = mitCode.split("\n")[0].trim();
    if (knapp && !teile.includes(knapp)) teile.push(knapp);

    aktuell = (aktuell as { cause?: unknown })?.cause;
  }

  return teile.join(" ← ") || String(err);
}

/**
 * Same thing, but with a classification of what that means for the next move. The distinction Luke
 * needs is not "what error code," but: LOWS A SECOND TRY? A time limit maybe. An unknown name never.
 * And then the cases are sorted.
 */
export function netzDiagnose(err: unknown, ziel?: string): string {
  const roh = fehlerText(err);
  const wo = ziel ? ` (${ziel})` : "";
  const nochmal = " Ein zweiter Versuch kann klappen.";
  const niemals = " Ein zweiter Versuch bringt nichts — hier stimmt die Konfiguration nicht.";

  if (/ENOTFOUND|EAI_AGAIN/i.test(roh)) {
    return `Der Name lässt sich nicht auflösen${wo} — DNS. ${roh}.${niemals}`;
  }
  if (/ECONNREFUSED/i.test(roh)) {
    return `Die Gegenstelle${wo} lehnt die Verbindung ab — dort hört niemand auf diesem Port. ${roh}.${niemals}`;
  }
  if (/CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|DEPTH_ZERO/i.test(roh)) {
    return `Die TLS-Prüfung schlägt fehl${wo} — das Zertifikat der Gegenstelle passt nicht. ${roh}.${niemals}`;
  }
  if (/ETIMEDOUT|ConnectTimeout|UND_ERR_CONNECT_TIMEOUT|HeadersTimeout|BodyTimeout/i.test(roh)) {
    return `Zeitüberschreitung beim Verbinden${wo} — die Gegenstelle antwortet nicht. ${roh}.${nochmal}`;
  }
  if (/ECONNRESET|EPIPE|socket hang up|other side closed/i.test(roh)) {
    return `Die Verbindung${wo} wurde mitten drin abgebrochen. ${roh}.${nochmal}`;
  }
  if (/EHOSTUNREACH|ENETUNREACH|ENETDOWN/i.test(roh)) {
    return `Kein Netzweg zur Gegenstelle${wo}. ${roh}.${niemals}`;
  }
  if (/407|proxy/i.test(roh)) {
    return `Ein Proxy lehnt die Anfrage ab${wo}. ${roh}.${niemals}`;
  }

  /*
   * "Fetch failed" ALL ALONE means: Node did not give the cause. This is rare and heard named,
   * instead of letting it pass as a full-fledged message - otherwise Lukas is looking for a meaning
   * that the text does not have.
   */
  if (/^fetch failed$/i.test(roh)) {
    return (
      `Die Verbindung${wo} ist gescheitert, ohne dass Node einen Grund mitgeliefert hat ` +
      `("fetch failed" ohne Ursache). Das ist alles, was bekannt ist — ` +
      `rate nicht, ob es DNS, TLS oder ein Proxy war.${nochmal}`
    );
  }

  return `${roh}${wo ? ` — beim Zugriff auf ${ziel}` : ""}`;
}
