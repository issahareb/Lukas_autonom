// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import { Client } from "ssh2";
import { ausgefallen as unavailable, merkeAusfall as recordOutage, merkeErfolg as recordSuccess } from "./outage";
import { logger } from "./logger";

/**
 * LUKAS_EXECUTION_BACKEND selects where commands run.
 * Docker opens an isolated container over SSH. Root inside the container
 * has internet access but no host mounts, host secrets or Docker socket.
 * SSH runs directly on the remote host. Host mode runs locally.
 * Both direct modes require explicit trust in the configured environment.
 * Configure VPS_SSH_HOST, VPS_SSH_USER, VPS_SSH_KEY and VPS_SSH_PORT.
 * LUKAS_SANDBOX_IMAGE selects the container image.
 */

export type ExecutionBackend = "docker" | "ssh" | "host";

const IDLE_MS = 15 * 60 * 1000;
const MAX_OUTPUT = 12000;
const MAX_CAPTURE = 64000;
const DEFAULT_IMAGE = process.env.LUKAS_SANDBOX_IMAGE ?? "python:3.12-slim";
const SANDBOX_NETWORK = "lukas-sandbox";

/*
 * When was a container last USED, before that the .State.StartedAt cleanup checked, so the age, a
 * container in which Lukas has been working continuously for 20 minutes was considered "idle" and
 * was removed in the middle of the work. It was inactivation — it's here now. In memory, not in DB:
 * after restarting the server, the map is empty, then the fallback reaches StartedAt and starts a
 * little earlier. That's the harmless direction of the error.
 */
const lastUsed = new Map<string, number>();

export function executionBackend(): ExecutionBackend {
  const value = (process.env.LUKAS_EXECUTION_BACKEND ?? "docker").trim().toLowerCase();
  if (value === "" || value === "docker") return "docker";
  if (value === "ssh" || value === "host") return value;
  if (value === "e2b") {
    throw new Error(
      "LUKAS_EXECUTION_BACKEND=e2b wird nicht mehr unterstützt — Lukas führt jetzt auf " +
        "{{BETREIBERS}} DigitalOcean-Droplet aus. Setze 'docker' (empfohlen), 'ssh' oder 'host'.",
    );
  }
  throw new Error(`Unbekanntes LUKAS_EXECUTION_BACKEND: ${value}`);
}

/**
 * Is the command running isolated from the host? The policy layer reads this to classify
 * execute_command as R1 or R3 depending on the backend.
 */
export function isIsolatedBackend(): boolean {
  try {
    return executionBackend() === "docker";
  } catch {
    // Misconfiguration must never accidentally result in the lower level.
    return false;
  }
}

function requireSshConfig(): { host: string; user: string; key: string; port: number } {
  const host = process.env.VPS_SSH_HOST;
  const key = process.env.VPS_SSH_KEY;
  if (!host || !key) {
    throw new Error(
      "VPS_SSH_HOST/VPS_SSH_KEY sind nicht gesetzt — ohne SSH-Zugang zum Droplet kann ich nichts ausführen.",
    );
  }
  return {
    host: host.trim(),
    user: process.env.VPS_SSH_USER?.trim() || "root",
    key: key.trim().replace(/\\n/g, "\n") + "\n",
    port: Number(process.env.VPS_SSH_PORT ?? 22),
  };
}

/** Runs a command via SSH on the droplet (host level, not in the container). */
/**
 * Run a command on the droplet. `stdin' pushes text in instead of squeezing it into the command
 * line. This is what the browser needs: its script is several kilobytes in size and is full of
 * reference marks — as an argument, that would be a citation minefield.
 */
/*
 * ANLASS: The dashboard said "Error: Timed out while waiting for handshake" and this is the message
 * from the ssh2 library, passed through unchanged — and it doesn't say anything to Lukas or the
 * operator. Lukas could not conclude from this whether the droplet is off, the key does not fit or
 * the browser is broken. He would have tried again with the same tool, then with another one that
 * runs the same way — and get the same ranting line each time. Everything that runs on the droplet
 * goes together: the sandbox, the browser, the operation of pages. Without this sentence, he tries
 * through the siblings and burns three rounds on the same cause. An agent who thinks he can turn on
 * a turned off server by another attempt will try it up to the round limit.
 */
/** Everything that goes to the droplet via SSH falls out together. */
const SSH_AREA = "droplet-ssh";

export function sshDiagnose(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string } | null)?.code ?? "";
  const wo = `${process.env.VPS_SSH_HOST ?? "?"}:${process.env.VPS_SSH_PORT ?? "22"}`;

  const suffix = process.env.LUKAS_BROWSER_URL?.trim()
    ? ` Betroffen sind die VPS-Shell und die VPS-Sandbox. Der separate Railway-Browser ` +
      `ist davon unabhängig: browse_page, browser_do und web_search bleiben verfügbar. ` +
      `Wiederhole keine SSH-Versuche; melde das Zugangsproblem über melde_dich_beim_betreiber.`
    : ` Betroffen ist damit ALLES, was auf dem Droplet läuft — Sandbox, Browser, ` +
    `Seiten bedienen. Probier nicht die anderen Werkzeuge durch, die scheitern ` +
    `am selben Punkt. Das kannst du nicht selbst reparieren: sag es {{BETREIBER}} über ` +
    `melde_dich_beim_betreiber.`;

  if (/waiting for handshake/i.test(raw)) {
    return (
      `Der Droplet (${wo}) antwortet nicht auf SSH — der Verbindungsaufbau lief in ` +
      `die Zeitüberschreitung. Meistens heißt das: der Server ist aus, oder eine ` +
      `Firewall lässt uns nicht mehr durch.` + suffix
    );
  }
  if (/authentication|All configured authentication methods failed/i.test(raw)) {
    return (
      `Der Droplet (${wo}) ist erreichbar, weist den Schlüssel aber ab. Der ` +
      `Zugang in VPS_SSH_KEY passt nicht (mehr) zum Server.` + suffix
    );
  }
  if (code === "ECONNREFUSED" || /ECONNREFUSED/.test(raw)) {
    return (
      `Der Droplet (${wo}) ist da, aber auf dem SSH-Port nimmt niemand ab — der ` +
      `SSH-Dienst läuft nicht oder hört auf einem anderen Port.` + suffix
    );
  }
  if (code === "ENOTFOUND" || /ENOTFOUND|EAI_AGAIN/.test(raw)) {
    return (
      `Der Name in VPS_SSH_HOST (${wo}) lässt sich nicht auflösen — die Adresse ` +
      `stimmt nicht oder der Droplet existiert nicht mehr.` + suffix
    );
  }
  if (code === "ETIMEDOUT" || /ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/.test(raw)) {
    return `Der Droplet (${wo}) ist über das Netz nicht erreichbar.` + suffix;
  }
  // Unknown: the original message MIT classification, not instead of it.
  return `SSH zum Droplet (${wo}) fehlgeschlagen: ${raw}` + suffix;
}

export function sshExec(
  command: string,
  timeoutMs: number,
  stdin?: string,
): Promise<{ stdout: string; stderr: string; code: number }> {
  const cfg = requireSshConfig();

  /*
   * If the droplet is just known to be dead, it won't even connect at all. Otherwise, each call will
   * run twenty seconds out of time — and each failed call will come back as a tool result, go into
   * the next model call and get paid there. Forty misses in a train are forty laps of context, and
   * the autonomous run starts again and again.
   */
  const known = unavailable(SSH_AREA);
  if (known) return Promise.reject(new Error(known));

  return new Promise((resolve, reject) => {
    const conn = new Client();
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      try { conn.end(); } catch { /* Verbindung ggf. schon zu */ }
      fn();
    };

    const timer = setTimeout(
      () => finish(() => reject(new Error(`Zeitüberschreitung nach ${Math.round(timeoutMs / 1000)}s`))),
      timeoutMs + 5000,
    );

    conn
      .on("ready", () => {
        conn.exec(command, (err, stream) => {
          if (err) return finish(() => { clearTimeout(timer); reject(err); });
          let stdout = "";
          let stderr = "";
          if (stdin !== undefined) {
            stream.write(stdin);
            stream.end();
          }
          stream
            .on("close", (code: number) => {
              clearTimeout(timer);
              // It went through: the way stands again.
              recordSuccess(SSH_AREA);
              finish(() => resolve({ stdout, stderr, code: code ?? 0 }));
            })
            .on("data", (d: Buffer) => { stdout += d.toString(); })
            .stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
        });
      })
      .on("error", (err) => {
        clearTimeout(timer);
        const diagnose = sshDiagnose(err);
        recordOutage(SSH_AREA, diagnose);
        finish(() => reject(new Error(diagnose)));
      })
      .connect({
        host: cfg.host,
        port: cfg.port,
        username: cfg.user,
        privateKey: cfg.key,
        /*
         * The connection setup has always been given ssh2s default of 20 seconds, even if the caller
         * gave 180 seconds, so a large time limit did not help the part that was most likely to
         * hang. Cutting it up: waiting longer than a minute for a handshake is no use, and if you
         * don't answer after 60 seconds, you don' t answer after 180 — and the train blocks for
         * that.
         */
        readyTimeout: Math.min(Math.max(timeoutMs, 20000), 60000),
      });
  });
}

/** One container per conversation so that files/packets are preserved in conversation. */
function containerName(conversationId: number): string {
  return `lukas-sandbox-${conversationId}`;
}

/** Package in simple quotation marks for the shell. */
export function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function formatResult(
  result: { stdout: string; stderr: string; code: number },
  timeout: number,
): string {
  const parts: string[] = [];
  if (result.stdout) parts.push(`STDOUT:\n${result.stdout}`);
  if (result.stderr) parts.push(`STDERR:\n${result.stderr}`);
  if (result.code === 124) parts.push(`(Abgebrochen: Zeitlimit von ${timeout}s erreicht)`);
  parts.push(`EXIT CODE: ${result.code}`);

  const out = parts.join("\n\n");
  return out.length > MAX_OUTPUT ? out.slice(0, MAX_OUTPUT) + "\n\n[... gekürzt]" : out;
}

async function ensureContainer(conversationId: number): Promise<string> {
  const name = containerName(conversationId);

  const running = await sshExec(
    `docker ps --filter name=^/${name}$ --format '{{.Names}}'`,
    20000,
  );
  if (running.stdout.trim() === name) return name;

  // Remove remains of a finished container of the same name
  await sshExec(`docker rm -f ${name} 2>/dev/null || true`, 20000);

  /*
   * The isolation decisions, each with reason: --network lukas-sandbox own network: Internet yes
   * (operators' wish), but NOT the default bridge. All containers can talk to each other on the
   * platform; Docker explicitly advises to have their own network for production. --cap-drop ALL
   * away with everything you need for breakouts (SYS_ADMIN, SYS_PTRACE, NET_RAW, MKNOD ...)
   * --cap-add ... only back what pip/apt really need to create and rewrite files - otherwise the
   * environment would be virtually unusable no-new-privileges no rights increase via setuid binaries
   * --memory / --cpus a rampage does not paralyze the droplet --pids-limit fork bombs run into the
   * void NO -v no host file system, no .env, no Docker socket NO --env no host variables, so no
   * secrets NO --privileged, of course, is here as a reminder --label so that the cleanup finds it
   * again sleep infinity container For docker exec, root IN the container remains conscious:
   * Operator wants a full rights environment, and root in the container is something other than root
   * on the host as long as the capabilities are gone.
   */
  await sshExec(`docker network create ${SANDBOX_NETWORK} 2>/dev/null || true`, 30000);

  const create = await sshExec(
    [
      "docker run -d",
      `--name ${name}`,
      "--label lukas-sandbox=1",
      `--network ${SANDBOX_NETWORK}`,
      "--cap-drop ALL",
      "--cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER --cap-add FSETID",
      "--cap-add SETGID --cap-add SETUID",
      "--security-opt no-new-privileges:true",
      "--memory 2g --memory-swap 2g --cpus 1.5 --pids-limit 512",
      "--workdir /work",
      DEFAULT_IMAGE,
      "sleep infinity",
    ].join(" "),
    90000,
  );
  if (create.code !== 0) {
    throw new Error(`Container konnte nicht gestartet werden: ${create.stderr.slice(0, 300)}`);
  }
  return name;
}

/*
 * Lukas himself runs as a privileged container on the droplet and jumps into the namespaces of PID
 * 1. No SSH is necessary, there is no separation to the host – therefore the second, explicit switch
 * LUKAS_HOST_EXECUTOR_ENABLED.
 */
function nsenterExec(
  command: string,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string; code: number }> {
  if ((process.env.LUKAS_HOST_EXECUTOR_ENABLED ?? "").trim().toLowerCase() !== "true") {
    return Promise.reject(
      new Error("Host-Executor ist deaktiviert. LUKAS_HOST_EXECUTOR_ENABLED=true setzen."),
    );
  }

  return new Promise((resolve, reject) => {
    const child = spawn(
      "nsenter",
      [
        "--target", "1",
        "--mount", "--uts", "--ipc", "--net", "--pid",
        "--root=/proc/1/root",
        "--wd=/root",
        "/bin/bash", "-lc", command,
      ],
      { detached: true, stdio: ["ignore", "pipe", "pipe"] },
    );

    let stdout = "";
    let stderr = "";
    let settled = false;
    const append = (current: string, chunk: Buffer) =>
      current.length >= MAX_CAPTURE
        ? current
        : current + chunk.toString("utf8").slice(0, MAX_CAPTURE - current.length);

    child.stdout?.on("data", (c: Buffer) => { stdout = append(stdout, c); });
    child.stderr?.on("data", (c: Buffer) => { stderr = append(stderr, c); });

    const terminate = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try { process.kill(-child.pid, signal); } catch { try { child.kill(signal); } catch { /* schon beendet */ } }
    };
    const timer = setTimeout(() => {
      terminate("SIGTERM");
      setTimeout(() => terminate("SIGKILL"), 2000).unref();
    }, timeoutMs);
    timer.unref();

    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? 0 });
    });
  });
}

export async function executeCommand(
  conversationId: number,
  command: string,
  timeoutSeconds = 60,
): Promise<string> {
  if (!command.trim()) throw new Error("command darf nicht leer sein");
  const timeout = Math.min(Math.max(timeoutSeconds, 1), 280);
  const backend = executionBackend();

  if (backend === "host") {
    return formatResult(await nsenterExec(command, timeout * 1000), timeout);
  }
  if (backend === "ssh") {
    return formatResult(
      await sshExec(`timeout ${timeout} sh -lc ${shQuote(command)}`, timeout * 1000),
      timeout,
    );
  }

  const name = await ensureContainer(conversationId);
  lastUsed.set(name, Date.now());
  const result = await sshExec(
    `docker exec ${name} timeout ${timeout} sh -lc ${shQuote(command)}`,
    timeout * 1000,
  );
  // Even after the command: a long run should not count as inaction.
  lastUsed.set(name, Date.now());
  return formatResult(result, timeout);
}

/*
 * Run command DIRECTLY on the droplet — not in the container — to allow Lukas to do things that
 * affect the host: install Hermes, set up services, re-engage system packages. This is real host
 * power: from here the trading credentials, the database and the running bots are accessible. How
 * strictly this is handled does NOT decide this file, but lib/policy.ts. Formerly it was fixed on R3
 * (permission for each command); today it is R1 — Operators decision: the droplet belongs to him,
 * Lukas has root there anyway, and an assistant who asks for each `apt install` is none. With
 * LUKAS_HOST_APPROVAL=true, the approval requirement comes back.This function only performs what the
 * policy has previously allowed through in both cases. The sentence here is deliberately not a
 * second truth about the stage—which is in policy.ts, and what Lukas learns about it generates
 * policyhint() from it.
 */
export async function executeOnHost(command: string, timeoutSeconds = 120): Promise<string> {
  if (!command.trim()) throw new Error("command darf nicht leer sein");
  const timeout = Math.min(Math.max(timeoutSeconds, 1), 600);
  const runner =
    executionBackend() === "host"
      ? nsenterExec(command, timeout * 1000)
      : sshExec(`timeout ${timeout} sh -lc ${shQuote(command)}`, timeout * 1000);
  return formatResult(await runner, timeout);
}

export async function resetSandbox(conversationId: number): Promise<string> {
  if (executionBackend() !== "docker") {
    return (
      "Kein Container aktiv: LUKAS_EXECUTION_BACKEND läuft direkt auf dem Droplet-Host. " +
      "Der ist dauerhaft und wird nicht zurückgesetzt."
    );
  }
  const name = containerName(conversationId);
  await sshExec(`docker rm -f ${name} 2>/dev/null || true`, 30000);
  lastUsed.delete(name);
  return "Sandbox zurückgesetzt — der nächste Befehl startet eine frische Umgebung.";
}

/*
 * Clean up orphaned containers. Without that, containers accumulate on the droplet until the memory
 * is full — each conversation creates one.
 */
export async function cleanupIdleSandboxes(): Promise<void> {
  try {
    // Names instead of IDs: only by name can we find the container in lastUsed again.
    const list = await sshExec(
      `docker ps --filter label=lukas-sandbox=1 --filter "status=running" --format '{{.Names}}'`,
      30000,
    );
    const names = list.stdout.split("\n").map((s) => s.trim()).filter(Boolean);
    if (names.length === 0) return;

    const cutoff = Date.now() - IDLE_MS;
    for (const name of names) {
      const used = lastUsed.get(name);

      let idleSince: number;
      if (used !== undefined) {
        idleSince = used;
      } else {
        // Unknown (server restart) — then the start counts as a substitute.
        const started = await sshExec(`docker inspect -f '{{.State.StartedAt}}' ${name}`, 20000);
        const startedAt = Date.parse(started.stdout.trim());
        if (!Number.isFinite(startedAt)) continue;
        idleSince = startedAt;
      }

      if (idleSince < cutoff) {
        await sshExec(`docker rm -f ${name}`, 30000);
        lastUsed.delete(name);
        logger.info({ name }, "Unused Lukas sandbox removed");
      }
    }
  } catch (err) {
    logger.warn({ err }, "Sandbox cleanup failed");
  }
}

let cleanupTimer: ReturnType<typeof setInterval> | null = null;

export function startSandboxCleanup(): void {
  if (!process.env.VPS_SSH_HOST || !process.env.VPS_SSH_KEY) return;
  if (!isIsolatedBackend()) return;
  cleanupTimer = setInterval(() => {
    cleanupIdleSandboxes().catch(() => {});
  }, 10 * 60 * 1000);
  logger.info("Sandbox Cleanup Launched (Every 10 Minutes)");
}

export function stopSandboxCleanup(): void {
  if (cleanupTimer) clearInterval(cleanupTimer);
  cleanupTimer = null;
}
