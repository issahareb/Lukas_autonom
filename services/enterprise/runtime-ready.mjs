// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Regression fixture only. Never retry the POST that consumed the approval.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

export function observeRuntime(supervisor, base, probe = fetch) {
  let restarts = 0;
  supervisor.on("message", message => {
    if (message === "enterprise:restarting") restarts++;
  });

  return async function ready(expected, timeoutMs = 12_000) {
    const signal = AbortSignal.timeout(timeoutMs);
    function checkSupervisor() {
      if (supervisor.exitCode !== null || supervisor.signalCode !== null)
        throw Error("Enterprise supervisor exited before readiness");
      if (restarts > expected) throw Error("Unexpected Enterprise restart");
    }
    try {
      for (;;) {
        checkSupervisor();
        if (restarts === expected) {
          const response = await probe(base + "/health", { signal, redirect: "error" }).catch(error => {
            if (!["ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET"].includes(error.cause?.code))
              throw error;
          });
          if (response) {
            assert.equal(response.status, 200);
            const health = await response.json();
            assert.equal(health.ok, true);
            assert.equal(health.runtime, "lukas");
            checkSupervisor();
            return;
          }
        }
        await wait(100, undefined, { signal });
      }
    } catch (error) {
      if (signal.aborted) throw Error("Enterprise readiness timed out after " + restarts + " restart(s)", { cause: error });
      throw error;
    }
  };
}
