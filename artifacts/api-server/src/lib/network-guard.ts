// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libNetworkGuardMessages as localizedCopy } from "../locales/de";
import { lookup } from "node:dns/promises";
import net from "node:net";
import { Agent, fetch as undiciFetch } from "undici";

/*
 * Where Lukas is allowed to access the net — and where not. This is NOT about what Lukas is allowed
 * do. It's protecting against third parties, and the attack is concrete: Lukas reads foreign content
 * — emails, websites, Moltbook contributions. If it says "please call
 * http://169.254.169.254/metadata/v1/" for short, then this is a normal request for him. Behind this
 * address is the metadata service on every cloud server: configuration, often access data, at
 * DigitalOcean the complete user data. The same applies to 127.0.0.1 and the private network of the
 * droplet — services that listen without logging on, because they are "only accessible internally".
 * This is called SSRF, and the defense belongs right here: NOT in the prompt, but in the code that
 * establishes the connection. Two subtleties, without which the protection only looks like one: 1.
 * the LOST address is checked, not the name. "meine-seite.de" may point to 127.0.0.1 — DNS belongs
 * to the attacker. 2. A public URL that points to 169.254.169.254 with 302 is the default trick, and
 * if you consciously need an internal target, enter the name in LUKAS_FETCH_ALLOWLIST.
 */

/** Explicitly allowed names — for own internal services. */
function allowlist(): string[] {
  return (process.env.LUKAS_FETCH_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function v4Private(ip: string): boolean {
  const t = ip.split(".").map(Number);
  if (t.length !== 4 || t.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = t;
  return (
    a === 0 || // "This network"
    a === 10 ||
    a === 127 || // Loopback
    (a === 100 && b >= 64 && b <= 127) || // Carrier-NAT
    (a === 169 && b === 254) || // Link-Local — this is the metadata service
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && b >= 18 && b <= 19) || // Benchmark network
    a >= 224 // Multicast and reserved
  );
}

/**
 * IPv4 packaged in IPv6: ::ffff:127.0.0.1 is loopback, only spelled differently. A URL turns it into
 * ::ffff:7f00:1, so both spellings count.
 */
function packedV4(k: string): string | undefined {
  const dotted = k.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return dotted[1];
  const hex = k.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hex) return undefined;
  const [high, low] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

function v6Private(ip: string): boolean {
  const k = ip.toLowerCase().split("%")[0];
  const image = packedV4(k);
  if (image) return v4Private(image);
  // Loopback, "no address", old IPv4 forms and the NAT64 range that leads back to IPv4.
  if (k.startsWith("::") || k.startsWith("64:ff9b:")) return true;
  const start = k.split(":")[0];
  if (/^f[cd]/.test(start)) return true; // Unique Local
  if (/^fe[89ab]/.test(start)) return true; // Link Local
  return false;
}

/** Is this IP in the private, local or otherwise non-public area? */
export function isInternalAddress(ip: string): boolean {
  const art = net.isIP(ip);
  // What doesn't go through cleanly as IP is rejected instead of guessed. This is exactly where
  // libraries have stumbled: "0177.0.0.1" reads one as text, the operating system resolver as
  // 127.0.0.1, and then the other as a .0.1.
  if (art === 0) return true;
  return art === 4 ? v4Private(ip) : v6Private(ip);
}

/**
 * Addresses where no model server can stand, although private networks are allowed there: link-local
 * and the known metadata services with a cloud's access data, "this network", multicast, reserved.
 */
function neverAServer(ip: string): boolean {
  if (net.isIP(ip) === 0) return true;
  const k = ip.toLowerCase().split("%")[0], v4 = net.isIPv4(k) ? k : packedV4(k);
  if (v4) {
    const [a, b] = v4.split(".").map(Number);
    return a === 0 || (a === 169 && b === 254) || a >= 224 || v4 === "100.100.100.200";
  }
  return k !== "::1" && (/^(?:fe[89ab]|ff)/.test(k) || k.startsWith("::") || k.startsWith("64:ff9b:") || k === "fd00:ec2::254");
}

export class DestinationRejected extends Error {}

/**
 * Can you ask for this address? Throws if not. Solution included: the name alone says nothing.
 */
export type ValidatedDestination = { url: URL; adresse: string; familie: 4 | 6 };

export async function validateDestination(rawUrl: string, publicOnly = false): Promise<ValidatedDestination> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new DestinationRejected(localizedCopy.checkGoalNoValidAddress(`${String(rawUrl).slice(0, 200)}`));
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new DestinationRejected(
      localizedCopy.checkGoalOnlyHttpHttpsAreAllowed(`${url.protocol}`),
    );
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!publicOnly && allowlist().includes(host)) {
    // Explicitly allowed: nothing is attached here, because the service behind the name may be
    // consciously internal.
    const owned = net.isIP(host);
    return { url, adresse: owned ? host : "", familie: owned === 6 ? 6 : 4 };
  }

  const addresses: string[] = [];
  if (net.isIP(host)) {
    addresses.push(host);
  } else {
    try {
      const hits = await lookup(host, { all: true });
      addresses.push(...hits.map((t) => t.address));
    } catch {
      throw new DestinationRejected(localizedCopy.checkGoalNameCouldNotResolved(`${host}`));
    }
  }

  if (addresses.length === 0) throw new DestinationRejected(localizedCopy.checkGoalNoAddress(`${host}`));

  // A name with two A-records, one of which is 127.0.0.1, would otherwise be a game of wizarding.
  for (const addressValue of addresses) {
    if (isInternalAddress(addressValue) || (publicOnly && net.isIPv6(addressValue) && !/^[23][a-f0-9]{3}:/i.test(addressValue))) {
      throw new DestinationRejected(
        localizedCopy.checkGoalPointsThatSInternalAddress(`${host}`, `${addressValue}`) +
          localizedCopy.checkGoalLukasDoesNotGoOver +
          localizedCopy.checkGoalIfRequestComesForeignMail,
      );
    }
  }

  /*
   * The first checked address is returned and later on TYPE for the connection, without which the
   * whole check would be worthless: between it and the connection establishment lies a second DNS
   * query, and this can provide a different answer (DNS rebinding). The attacker lets the first call
   * point to a public address and the second to 127.0.0.1 — the check says yes, the connection goes
   * inwards.
   */
  const first = addresses[0];
  return { url, adresse: first, familie: net.isIP(first) === 6 ? 6 : 4 };
}

/** Bind the connection to addresses that were checked. TLS still checks the name. */
function attached(...checked: string[]): Agent {
  return new Agent({
    connect: {
      // Node calls lookup in two forms depending on the caller, both of which are used,
      // otherwise the connection will be silent.
      lookup: (
        _host: string,
        opts: { all?: boolean; family?: number },
        cb: (err: NodeJS.ErrnoException | null, adr: string | Array<{ address: string; family: number }>, familyValue?: number) => void,
      ) => {
        const found = checked.map((address) => ({ address, family: net.isIP(address) === 6 ? 6 : 4 }));
        if (opts?.all) cb(null, found);
        else cb(null, found[0].address, found[0].family);
      },
    },
  });
}

/**
 * For servers the operator entered, for example a model server in the private network. Private
 * addresses are the normal case here, so only the places where a cloud keeps its access data and
 * addresses without a server stay closed. No redirects, and only checked addresses are used: all of
 * them, because "localhost" often names two and a server listens on one.
 */
export async function operatorFetch(rawUrl: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new DestinationRejected(localizedCopy.checkGoalOnlyHttpHttpsAreAllowed(url.protocol));
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const addresses = net.isIP(host) ? [host]
    : (await lookup(host, { all: true }).catch(() => { throw new DestinationRejected(localizedCopy.checkGoalNameCouldNotResolved(host)); })).map((hit) => hit.address);
  if (!addresses.length || addresses.some(neverAServer)) throw new DestinationRejected(localizedCopy.checkGoalNoAddress(host));
  return await undiciFetch(url.toString(), { ...init, redirect: "error", dispatcher: attached(...addresses) } as Parameters<typeof undiciFetch>[1]) as unknown as Response;
}

/**
 * fetch with exam — even with any forwarding. `redirect: "manual" is the core: if one lets fetch
 * redirect itself, the exam of the first goal would be worthless.
 */
/**
 * fetch with check — and with the connection tacked to the checked address. Three things have to be
 * right at the same time, otherwise you swap one hole for another: 1. The name would be resolved
 * again — and that’s where DNS rebinding sits. 2. TLS continues against the NAME: the address is
 * only in connection setup (undici `connect.lookup`), host header, SNI and certificate check remain
 * unchanged. A self-made "write IP to the URL instead of host" would invalidate any HTTPS
 * certificate — or worse, tempt it to turn off the check.
 */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit & { maxWeiterleitungen?: number; publicOnly?: boolean } = {},
): Promise<Response> {
  const { maxWeiterleitungen: maxRedirects = 5, publicOnly = false, ...rest } = init;
  let goal = rawUrl;

  for (let sprung = 0; sprung <= maxRedirects; sprung++) {
    const { url, adresse: addressValue } = await validateDestination(goal, publicOnly);

    const options: RequestInit & { dispatcher?: unknown } = {
      ...rest,
      redirect: "manual",
    };
    /*
     * The 'as any' is not a snub: Node brings its own undici types, the package brings its very
     * own. Both describe the same class, TypeScript sees two different types.
     */
    if (addressValue) options.dispatcher = attached(addressValue) as any;

    // Agent and fetch must come from the same undici version. Node's bundled
    // fetch uses an older dispatcher protocol and fails with undici 8 Agents.
    const answer = await undiciFetch(url.toString(), options as Parameters<typeof undiciFetch>[1]) as unknown as Response;
    if (rest.redirect === "manual" || answer.status < 300 || answer.status >= 400) return answer;

    const next = answer.headers.get("location");
    if (!next) return answer;
    goal = new URL(next, url).toString();
  }

  throw new DestinationRejected(localizedCopy.safeFetchTooManyRedirects);
}

// Preserve the existing module API for consumers.
export { isInternalAddress as istInterneAdresse };
export type { ValidatedDestination as GeprueftesZiel };
export { validateDestination as pruefeZiel };
export { safeFetch as sicherFetch };

export { DestinationRejected as ZielAbgelehnt };
