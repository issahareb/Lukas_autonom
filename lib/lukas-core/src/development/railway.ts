// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Sandbox } from "railway";
import { assertLab, IDLE_MINUTES, type Interaction, type Storage, type Project, type Verdict } from "./project";
import type { Policy } from "./policy";
import { BUILD, CHECK, DOCKERFILE, RUNNER, parseVerdict, payload } from "./runner";

export type Guest = {
  id: string;
  prepare(signal: AbortSignal): Promise<string>;
  verify(
    project: Project,
    check: string,
    signal: AbortSignal,
    interaction?: Interaction,
    storage?: Storage,
  ): Promise<Verdict>;
};
export type Provider = {
  preflight(signal: AbortSignal): Promise<void>;
  create(): Promise<Guest>;
  destroy(id: string): Promise<void>;
};

const endpoint = "https://backboard.railway.com/graphql/v2";
export function railwayProvider(
  policy: Policy,
  load = () => import("railway"),
  request = globalThis.fetch,
): Provider {
  const { token, projectId, environmentId } = policy;
  const options = {
    endpoint,
    token,
    environmentId,
    authType: "project-token" as const,
    verbose: false,
    tcpProxyWsEndpoint: "wss://ssh.railway.com:2226/ws/exec",
    execSocketPool: false as const,
    fetch: ((url, init) =>
      request(url, { ...init, redirect: "error", signal: AbortSignal.timeout(25_000) })) as typeof fetch,
  };

  async function scope(signal: AbortSignal, requireEmpty = false) {
    // Deletion must still work if a service appeared since admission. Read only
    // IDs and never fetch shared variables, keys, deployment details or logs.
    const check = requireEmpty
      ? {
          query:
            "query LabScope($id: String!) { projectToken { projectId environmentId } environment(id: $id) { id serviceInstances { edges { node { id } } } } }",
          variables: { id: environmentId },
        }
      : { query: "query LabScope { projectToken { projectId environmentId } }" };
    const response = await request(endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers: { "content-type": "application/json", "project-access-token": token },
      body: JSON.stringify(check),
    });
    assertLab(response.ok, "railway-scope", 503);
    const data = (await response.json()) as {
      errors?: unknown;
      data?: {
        projectToken?: { projectId: string; environmentId: string };
        environment?: { id: string; serviceInstances?: { edges?: unknown[] } };
      };
    };
    const actual = data?.data?.projectToken;
    assertLab(
      !data?.errors && actual?.projectId === projectId && actual.environmentId === environmentId,
      "railway-scope",
      503,
    );
    if (requireEmpty) {
      const current = data.data?.environment;
      const services = current?.serviceInstances?.edges;
      assertLab(current?.id === environmentId && Array.isArray(services), "railway-scope", 503);
      assertLab(!services.length, "environment-in-use", 409);
    }
  }

  function guest(box: Sandbox): Guest {
    function safe(signal: AbortSignal) {
      signal.throwIfAborted();
      assertLab(
        box.environmentId === environmentId &&
          box.networkIsolation === "ISOLATED" &&
          box.status === "RUNNING" &&
          !box.image &&
          !box.sleepAfterIdleMinutes &&
          box.domains.length === 0 &&
          box.destroyAfterIdleMinutes === IDLE_MINUTES,
        "unsafe-sandbox",
        503,
      );
    }
    const write = async (path: string, value: string, signal: AbortSignal) => {
      safe(signal);
      await box.files.write(path, value, { mode: 0o600 });
    };
    return {
      id: box.id,
      async prepare(signal) {
        await write("/tmp/lukas-runner/Dockerfile", DOCKERFILE, signal);
        await write("/tmp/lukas-runner/check.cjs", RUNNER, signal);
        safe(signal);
        const result = await box.exec(BUILD, { signal, timeoutSec: 300, maxOutputBytes: 65_536 });
        assertLab(
          !result.truncated &&
            !result.timedOut &&
            result.exitCode === 0 &&
            /^sha256:[a-f0-9]{64}$/.test(result.stdout.trim()),
          "runner-unavailable",
          503,
        );
        return result.stdout.trim();
      },
      async verify(project, check, signal, interaction, storage) {
        const input = payload(project, check, randomUUID(), interaction, storage);
        await write("/tmp/lukas-input.json", input, signal);
        safe(signal);
        const result = await box.exec(CHECK, { signal, timeoutSec: 90, maxOutputBytes: 2_000_000 });
        assertLab(!result.truncated && !result.timedOut && result.exitCode === 0, "runner-unavailable", 503);
        return parseVerdict(result.stdout, input);
      },
    };
  }

  return {
    async preflight(signal) {
      await scope(signal, true);
      const { Sandbox } = await load();
      // This environment is exclusively for this installation. Never adopt a foreign VM.
      const current = await Sandbox.list({ ...options, first: 100 });
      assertLab(
        current.every((box) => box.status === "DESTROYED"),
        "environment-in-use",
        409,
      );
    },
    async create() {
      const { Sandbox } = await load();
      const box = await Sandbox.create({
        ...options,
        networkIsolation: "ISOLATED",
        resources: { cpu: 1, memoryGB: 2 },
        destroyAfterIdleMinutes: IDLE_MINUTES,
      });
      // Record the ID even if the following isolation checks reject the provider's response.
      return guest(box);
    },
    async destroy(id) {
      await scope(AbortSignal.timeout(15_000));
      const { Sandbox, SandboxNotFoundError } = await load();
      for (let attempt = 0; attempt < 8; attempt++) {
        if (attempt) await delay(1200);
        let box: Sandbox;
        try {
          box = await Sandbox.connect(id, options);
        } catch (error) {
          if (error instanceof SandboxNotFoundError) return;
          throw error;
        }
        assertLab(box.id === id && box.environmentId === environmentId, "unsafe-sandbox", 503);
        if (box.status === "DESTROYED") return;
        if (!attempt && box.status !== "DESTROYING") await box.destroy();
      }
      throw Error("Deletion pending");
    },
  };
}
