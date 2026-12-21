// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libErrorMessageMessages as localizedCopy } from "../locales/de";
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
const MAX_DEPTH = 5;

/**
 * The error text and all the causes, as one line. Double levels drop out: undici likes to repeat the
 * same message two levels deep, and "fetch failed: fetch failed" doesn't help anyone.
 */
export function errorText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;

  for (let i = 0; i < MAX_DEPTH && current; i++) {
    const text =
      current instanceof Error
        ? current.message
        : typeof current === "string"
          ? current
          : "";
    const code = (current as { code?: unknown })?.code;
    const withCode = code && typeof code === "string" && !text.includes(code)
      ? `${text} (${code})`
      : text;

    const firstLine = withCode.split("\n")[0].trim();
    if (firstLine && !parts.includes(firstLine)) parts.push(firstLine);

    current = (current as { cause?: unknown })?.cause;
  }

  return parts.join(" ← ") || String(err);
}

/**
 * Same thing, but with a classification of what that means for the next move. The distinction Lukas
 * needs is not "what error code," but: LOWS A SECOND TRY? A time limit maybe. An unknown name never.
 * And then the cases are sorted.
 */
export function diagnoseNetwork(err: unknown, goal?: string): string {
  const raw = errorText(err);
  const wo = goal ? ` (${goal})` : "";
  const again = localizedCopy.againNetworkDiagnoseSecondAttemptCanWork;
  const never = localizedCopy.neverNetworkDiagnoseSecondAttemptUselessHereConfiguration;

  if (/ENOTFOUND|EAI_AGAIN/i.test(raw)) {
    return localizedCopy.networkDiagnoseNameCannotResolvedDns(`${wo}`, `${raw}`, `${never}`);
  }
  if (/ECONNREFUSED/i.test(raw)) {
    return localizedCopy.networkDiagnoseRemoteWillRefuseConnectNo(`${wo}`, `${raw}`, `${never}`);
  }
  if (/CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|DEPTH_ZERO/i.test(raw)) {
    return localizedCopy.networkDiagnoseTlsTestFailsCertificateOpposite(`${wo}`, `${raw}`, `${never}`);
  }
  if (/ETIMEDOUT|ConnectTimeout|UND_ERR_CONNECT_TIMEOUT|HeadersTimeout|BodyTimeout/i.test(raw)) {
    return localizedCopy.networkDiagnoseTimeoutWhenConnectingCounterpartDoes(`${wo}`, `${raw}`, `${again}`);
  }
  if (/ECONNRESET|EPIPE|socket hang up|other side closed/i.test(raw)) {
    return localizedCopy.networkDiagnoseCompoundWasTerminatedMiddle(`${wo}`, `${raw}`, `${again}`);
  }
  if (/EHOSTUNREACH|ENETUNREACH|ENETDOWN/i.test(raw)) {
    return localizedCopy.networkDiagnoseNoNetworkRouteOppositeStation(`${wo}`, `${raw}`, `${never}`);
  }
  if (/407|proxy/i.test(raw)) {
    return localizedCopy.networkDiagnoseProxyRejectsRequest(`${wo}`, `${raw}`, `${never}`);
  }

  /*
   * "Fetch failed" ALL ALONE means: Node did not give the cause. This is rare and heard named,
   * instead of letting it pass as a full-fledged message - otherwise Lukas is looking for a meaning
   * that the text does not have.
   */
  if (/^fetch failed$/i.test(raw)) {
    return (
      localizedCopy.networkDiagnoseConnectionFailedWithoutNodeProviding(`${wo}`) +
      localizedCopy.networkDiagnoseFetchFailedWithoutCauseThat +
      localizedCopy.networkDiagnoseDonTGuessIfWas(`${again}`)
    );
  }

  return `${raw}${wo ? localizedCopy.networkDiagnoseWhenAccessing(`${goal}`) : ""}`;
}

// Preserve the existing module API for consumers.
export { errorText as fehlerText };
export { diagnoseNetwork as netzDiagnose };
