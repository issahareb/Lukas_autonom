// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { sensitiveProfile } from "./sensitive-profile";
import type { BrowserGuard } from "./browser-plan";
import { sensitiveProfile } from "./sensitive-profile";
import { libBrowserMessages as localizedCopy } from "../locales/de";
import { browserServiceConfigured, browserServiceCall } from "./browser-service";
import { sshExec, shQuote } from "./code-sandbox";
import { BROWSER_SCRIPT } from "./browser-script";
import { BROWSER_OPERATOR_SCRIPT } from "./browser-operator-script";
import { logger } from "./logger";
import type { WalletValue } from "./wallet";

/*
 * A real browser for Lukas. fetch_url only gets the raw HTML. Higgsfield — and pretty much every
 * modern site — is an empty hue: the content is created in the browser. Lukas has therefore
 * truthfully reported that he does not see the prompts and assets. He couldn't see it. With
 * LUKAS_BROWSER_URL, reading and operation run on separate railway service without SSH/VPS. Only
 * installations WITHOUT this configuration use the following old droplet adapter. No silent relapse
 * of RPC errors. Historical adapter: in its own container on Operators Droplet, not Railway. Two
 * reasons. First, there is already the execution environment with SSH access; a browser on Railway
 * would be a second location with its own installation. Secondly, a browser that opens foreign pages
 * is exactly the kind of program that you don’t let run next to your own server. The container is
 * durable and is NOT covered by the idle cleanup (other label): the initial installation takes a few
 * minutes, you do not want to pay again every 15 minutes.
 */

const CONTAINER = "lukas-browser";
const IMAGE = process.env.LUKAS_BROWSER_IMAGE ?? "node:22-bookworm-slim";
const NETWORK = "lukas-sandbox";

/*
 * What is the condition of the container? Before that, only `docker ps` was asked — this lists only
 * Running containers. A stopped or just created container was thus "not there", so a new one was
 * created, and Docker replied with "The container name /lukas-browser is already in use".
 */
async function state(): Promise<"laeuft" | "gestoppt" | "fehlt"> {
  const r = await sshExec(
    `docker ps -a --filter name=^/${CONTAINER}$ --format '{{.State}}'`,
    20000,
  );
  const s = r.stdout.trim().split("\n")[0]?.trim() ?? "";
  if (!s) return "fehlt";
  return s === "running" ? "laeuft" : "gestoppt";
}

/** Does the browser really run in it? A container alone is not enough. */
async function browserReady(): Promise<boolean> {
  const r = await sshExec(
    `docker exec ${CONTAINER} sh -lc ${shQuote(
      "cd /browser && node -e \"require('playwright').chromium.executablePath()\" >/dev/null 2>&1 && echo ja",
    )}`,
    60000,
  );
  return r.stdout.includes("ja");
}

/*
 * The first time it is installed: playwright plus Chromium with system packages. Don’t know that you
 * have a finished Playwright image: its tag must match the installed Playwright version, and a wrong
 * version will not fail until the first call. `npx playwright install` gets exactly the browser
 * belonging to the library that has just been installed — nothing can break up.
 */
async function startContainer(): Promise<void> {
  await sshExec(`docker network create ${NETWORK} 2>/dev/null || true`, 30000);

  // First try to restart an existing one. Throw away and rebuild it means paying for the browser
  // installation once again.
  if ((await state()) === "gestoppt") {
    const an = await sshExec(`docker start ${CONTAINER}`, 60000);
    if (an.code === 0 && (await browserReady())) return;
  }

  // Only now throw away – and with `|| true`, so that a rest does not block the rebuilding.
  await sshExec(`docker rm -f ${CONTAINER} 2>/dev/null || true`, 60000);

  const start = await sshExec(
    [
      "docker run -d",
      `--name ${CONTAINER}`,
      "--label lukas-browser=1",
      `--network ${NETWORK}`,
      // Chromium needs more than the sandbox: own processes per tab, and /dev/shm is much too small
      // for a render engine in the standard.
      "--shm-size 1g",
      "--memory 3g --memory-swap 3g --cpus 2 --pids-limit 2048",
      "--security-opt no-new-privileges:true",
      "--workdir /browser",
      /*
       * Without that, every login is gone at the next container launch – and that is exactly what
       * you want: Operator logs in once (or even if it is not.) Lukas with stored access data, after
       * which the session remains as in a real browser.
       */
      "-v lukas-browser-profile:/browser/profile",
      IMAGE,
      "sleep infinity",
    ].join(" "),
    120000,
  );
  if (start.code !== 0) {
    throw new Error(localizedCopy.startContainerBrowserContainerDoesNotStart(`${start.stderr.slice(0, 300)}`));
  }

  logger.info("Browser set up in the container – this takes a few minutes the first time");

  /*
   * From Playwright 1.49, the headless variant is its own package. `install chromium` alone does NOT
   * fetch it, and in headless operation Playwright starts exactly it. The result was in the
   * dashboard: "Executable doesn't exist at .../chromium_headless_shell-1148/...". The installation
   * reported success, the browser was missing anyway.
   */
  const setup = await sshExec(
    `docker exec ${CONTAINER} sh -lc ${shQuote(
      "mkdir -p /browser && cd /browser && npm init -y >/dev/null 2>&1 && " +
        "npm i playwright@1.49.1 >/dev/null 2>&1 && " +
        "npx playwright install --with-deps chromium chromium-headless-shell",
    )}`,
    900000,
  );
  if (setup.code !== 0) {
    await sshExec(`docker rm -f ${CONTAINER} 2>/dev/null || true`, 30000);
    throw new Error(`Browser-Installation fehlgeschlagen: ${setup.stderr.slice(0, 500)}`);
  }

  /*
   * See if there is a browser, the installation has reported success before, without a browser
   * having existed after that, and a success message is not a check — the attempt to start is one.
   */
  const probe = await sshExec(
    `docker exec ${CONTAINER} sh -lc ${shQuote(
      "cd /browser && node -e \"require('playwright').chromium.launch().then(b=>b.close()).then(()=>console.log('bereit'))\"",
    )}`,
    180000,
  );
  if (!probe.stdout.includes("bereit")) {
    throw new Error(
      localizedCopy.startContainerBrowserCannotStartedAfterInstallation +
        `${(probe.stderr || probe.stdout).slice(0, 600)}`,
    );
  }
  logger.info("Browser container is ready");
}

/*
 * Just ONE facility at a time. Two parallel calls both saw "no container" and both created one — the
 * second one ran in "name is already in use." As long as one facility is running, everyone else is
 * waiting for the same promise.
 */
let runningSetup: Promise<void> | null = null;

export async function ensureBrowser(): Promise<void> {
  if (browserServiceConfigured()) { await browserServiceCall("healthz"); return; }
  if (sensitiveProfile !== "legacy") throw Error("A separate browser service is required");
  if ((await state()) === "laeuft" && (await browserReady())) return;

  if (!runningSetup) {
    runningSetup = startContainer().finally(() => {
      runningSetup = null;
    });
  }
  await runningSetup;
}

export type BrowseResult = {
  ok: boolean;
  fehler?: string;
  status?: number | null;
  url?: string;
  titel?: string;
  text?: string;
  links?: string[];
  medien?: string[];
  mehrGeklickt?: number;
};

/**
 * A page really open: wait until it is built, scroll, press "load more", and then publish text,
 * links and media.
 */
export async function renderPage(url: string, scrolls = 12): Promise<BrowseResult> {
  if (browserServiceConfigured()) return browserServiceCall<BrowseResult>("render", { url, scrolls });
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(localizedCopy.renderPageOnlyHttpHttpsUrlsAre);
  }
  await ensureBrowser();

  // Write the script freshly on each call: the version from this repo always applies, even if the
  // container comes from an old deploy.
  const write = await sshExec(
    `docker exec -i ${CONTAINER} sh -lc ${shQuote("cat > /browser/browse.cjs")}`,
    60000,
    BROWSER_SCRIPT,
  );
  if (write.code !== 0) {
    throw new Error(localizedCopy.renderPageBrowserScriptCouldNotDiscarded(`${write.stderr.slice(0, 300)}`));
  }

  const run = await sshExec(
    `docker exec ${CONTAINER} sh -lc ${shQuote(
      `cd /browser && node browse.cjs ${shQuote(url)} ${Number(scrolls) || 12}`,
    )}`,
    180000,
  );

  const line = run.stdout.trim().split("\n").filter(Boolean).pop() ?? "";
  try {
    return JSON.parse(line) as BrowseResult;
  } catch {
    return {
      ok: false,
      fehler:
        localizedCopy.fehlerRenderPageBrowserDidNotReturnAnything(`${run.code}`) +
        `${run.stderr.slice(0, 500)}`,
    };
  }
}

// ── BEDIENEN ────────────────────────────────────────────────────────────────

export type Step = {
  art: "oeffne" | "klicke" | "tippe" | "taste" | "waehle" | "lade_hoch" | "scrolle" | "warte";
  wahl?: string;
  url?: string;
  text?: string;
  wert?: string;
  taste?: string;
  datei?: string;
  anzahl?: number;
  ms?: number;
  timeout?: number;
};

export type OperationResult = {
  ok: boolean;
  /** The operator has the wheel. None of the steps ran. */
  uebernommen?: boolean;
  fehler?: string;
  url?: string;
  titel?: string;
  /** A step was left out because the person decides about it alone. Everything before it ran. */
  einzeln?: boolean;
  schritte?: Array<{ nummer: number; art: string; ok: boolean; info: string }>;
  felder?: string[];
  text?: string;
  /** Base64-encoded JPEG of the viewport shown to L.U.K.A.S. */
  bild?: string | null;
};

/**
 * Serve a page: click, type, send — in a session that remains. `access' carries the access data into
 * the environment of THE CONTAINER. They are therefore neither in the step plan nor in the
 * conversation; in the plan only {{USER}} or {{PASSWORT}}.
 */
export async function operatePage(
  session: string,
  steps: Step[],
  access?: Record<string, string>,
  wallet?: Record<string, WalletValue>,
  guard?: BrowserGuard,
): Promise<OperationResult> {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { ok: false, fehler: localizedCopy.fehlerOperatePageNoStepSpecified };
  }
  if (steps.length > 40) {
    return { ok: false, fehler: localizedCopy.fehlerOperatePageMoreThanStepsOncePart };
  }
  if (browserServiceConfigured()) return browserServiceCall<OperationResult>("operate", { sitzung: session, schritte: steps, zugang: access, ...(wallet && Object.keys(wallet).length ? { tresor: wallet } : {}), ...(guard ? { schutz: guard } : {}) });
  if (guard) return { ok: false, fehler: "Guarded browsing requires the isolated browser service." };
  await ensureBrowser();

  const store = await sshExec(
    `docker exec -i ${CONTAINER} sh -lc ${shQuote("cat > /browser/bedienen.cjs")}`,
    60000,
    BROWSER_OPERATOR_SCRIPT,
  );
  if (store.code !== 0) {
    return { ok: false, fehler: localizedCopy.fehlerOperatePageScriptWasNotPutDown(`${store.stderr.slice(0, 300)}`) };
  }

  const planStore = await sshExec(
    `docker exec -i ${CONTAINER} sh -lc ${shQuote("cat > /browser/plan.json")}`,
    30000,
    JSON.stringify(steps),
  );
  if (planStore.code !== 0) {
    return { ok: false, fehler: localizedCopy.fehlerOperatePagePlanWasNotAbandoned(`${planStore.stderr.slice(0, 300)}`) };
  }

  /*
   * The access data goes as -e to docker exec. They are thus briefly in the command line on the
   * droplet — this is Operator’s own server, and the alternative way (write file) would not be
   * better. What matters is that they do NOT go through the model and are not in any protocol.
   */
  const environment = Object.entries(access ?? {})
    .filter(([name]) => /^[A-Z_]+$/.test(name))
    .map(([name, value]) => `-e LUKAS_WEB_${name}=${shQuote(value)}`)
    .join(" ");

  const run = await sshExec(
    `docker exec ${environment} ${CONTAINER} sh -lc ${shQuote(
      `cd /browser && node bedienen.cjs ${shQuote(session)} plan.json`,
    )}`,
    240000,
  );

  const line = run.stdout.trim().split("\n").filter(Boolean).pop() ?? "";
  try {
    return JSON.parse(line) as OperationResult;
  } catch {
    return {
      ok: false,
      fehler:
        localizedCopy.fehlerRenderPageBrowserDidNotReturnAnything(`${run.code}`) +
        `${run.stderr.slice(0, 500)}`,
    };
  }
}

// Preserve the existing module API for consumers.
export type { BrowseResult as BrowseErgebnis };
export type { Step as Schritt };
export type { OperationResult as BedienErgebnis };
export { operatePage as bedienePage };
