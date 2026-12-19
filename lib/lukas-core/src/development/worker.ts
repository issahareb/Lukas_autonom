// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import {
  LabError,
  INFRA_RESERVE,
  MAX_ATTEMPTS,
  assertLab,
  readProject,
  receipt,
  type CheckFailure,
  type Evidence,
  type Project,
} from "./project";
import type { Access, Draft, Usage } from "./policy";
import type { Guest, Provider } from "./railway";
import { JobStore, routeOf, scopeOf, type Job } from "./store";

function bounded<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export class DevelopmentWorker {
  private timer?: ReturnType<typeof setInterval>;
  private task?: Promise<void>;
  private stopping = false;
  private pendingRemoval = new Set<Promise<void>>();
  private active?: { id: string; abort: AbortController };
  constructor(
    private store: JobStore,
    private access: Access,
    private draft: Draft,
    private provider: Provider,
  ) {}

  start() {
    if (this.timer) return;
    this.stopping = false;
    this.timer = setInterval(() => this.wake(), 15_000);
    this.timer.unref();
    this.wake();
  }

  async stop() {
    this.stopping = true;
    clearInterval(this.timer);
    this.timer = undefined;
    this.active?.abort.abort(new LabError("interrupted"));
    // Give cleanups the host's shutdown grace period before its pool closes.
    await this.task;
    await Promise.allSettled([...this.pendingRemoval]);
  }

  cancel(id: string) {
    if (this.active?.id === id) this.active.abort.abort(new LabError("cancelled"));
  }

  wake() {
    if (this.stopping) return Promise.resolve();
    // The database lease owns execution, never the lifetime of an HTTP request.
    this.task ??= this.drain()
      .catch(() => {
        // No raw provider or database errors, prompts or tokens in logs.
        console.warn("Development worker unavailable, pending jobs will be reconciled.");
      })
      .finally(() => {
        this.task = undefined;
      });
    return this.task;
  }

  private async allowed(owner: string) {
    return (await this.access.allowed(owner)) && (!this.access.canRun || (await this.access.canRun(owner)));
  }

  private async drain() {
    await this.store.expire();
    if (this.stopping) return;
    const job = await this.store.claim();
    if (!job) return;
    const abort = new AbortController();
    this.active = { id: job.id, abort };
    const stop = (code: string) => abort.abort(new LabError(code));
    if (this.stopping) stop("interrupted");
    const deadline = setTimeout(() => stop("timeout"), Math.max(0, job.deadline.getTime() - Date.now()));
    let polling = false;
    const pulse = setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        await this.store.heartbeat(job);
        if (!(await this.allowed(job.owner))) stop("denied");
      } catch (e) {
        stop(e instanceof LabError ? e.code : "interrupted");
      } finally {
        polling = false;
      }
    }, 2500);
    let evidence: Evidence | undefined,
      error = job.error;
    try {
      if (job.state === "running") evidence = await this.execute(job, abort.signal);
    } catch (e) {
      const cause = abort.signal.aborted ? abort.signal.reason : e;
      error = cause instanceof LabError ? cause.code : "unavailable";
    } finally {
      clearInterval(pulse);
      clearTimeout(deadline);
      this.active = undefined;
      // Cleanup has an independent timeout and must run even after a stop or a database outage.
      const owns = await this.store.cleaning(job).catch(() => false);
      let clean = !job.creating && !job.sandbox_id;
      if (job.sandbox_id && job.environment_id === this.store.policy.environmentId) {
        try {
          await bounded(this.provider.destroy(job.sandbox_id), AbortSignal.timeout(45_000));
          clean = true;
        } catch {
          clean = false;
        }
      }
      if (owns) await this.store.finish(job, clean, evidence, error);
    }
  }

  private async execute(job: Job, signal: AbortSignal): Promise<Evidence> {
    const policy = this.store.policy;
    assertLab(
      job.environment_id === policy.environmentId &&
        job.account === policy.account &&
        job.model === routeOf(policy) &&
        job.reservation <= policy.dailyMicros,
      "configuration-changed",
      409,
    );
    const guard = async () => {
      signal.throwIfAborted();
      await this.store.heartbeat(job);
      assertLab(await this.allowed(job.owner), "denied", 403);
      signal.throwIfAborted();
    };
    await guard();
    await bounded(this.provider.preflight(signal), signal);
    const assignment = { ...job.assignment };
    let guest: Guest | undefined,
      image = "",
      failure: CheckFailure | undefined;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      job.attempt = attempt;
      await guard();
      await this.store.progress(job, attempt === 1 ? "design" : "repair");
      const quote = await this.store.quote();
      assertLab(quote.reservation <= job.reservation, "configuration-changed", 409);
      const settle = await this.access.beforeAttempt(job.owner);
      let result: string,
        usage: Usage | undefined,
        success = false;
      try {
        signal.throwIfAborted();
        const modelSignal = AbortSignal.any([signal, AbortSignal.timeout(150_000)]);
        const maximum = (job.reservation - INFRA_RESERVE) / MAX_ATTEMPTS;
        result = await bounded(
          this.draft(assignment, failure, modelSignal, maximum, (receipt) => {
            usage = receipt;
          }),
          modelSignal,
        );
        success = true;
      } catch {
        throw new LabError("model-unavailable", 503);
      } finally {
        await settle(success, usage);
        if (usage) await this.store.recordUsage(job, usage);
      }
      let project: Project;
      try {
        project = readProject(result);
      } catch {
        failure = "invalid-output";
        await this.store.progress(job, "retry", failure);
        continue;
      }
      if (!guest) {
        // Do not rent a machine until a well-formed project actually needs testing.
        await guard();
        // The first draft may take minutes. Verify the target again immediately before provisioning.
        await bounded(this.provider.preflight(signal), signal);
        await guard();
        await this.store.progress(job, "creating");
        job.creating = true;
        const creation = this.provider.create();
        try {
          guest = await bounded(creation, AbortSignal.any([signal, AbortSignal.timeout(120_000)]));
        } catch {
          // A timed-out create may still complete. Never issue a replacement create.
          const removal = creation
            .then(async (late) => {
              await this.store.rememberLate(job, late.id).catch(() => {});
              await bounded(this.provider.destroy(late.id), AbortSignal.timeout(45_000));
              await this.store.confirmLateRemoval(job, late.id);
            })
            .catch(() => {});
          this.pendingRemoval.add(removal);
          void removal.finally(() => this.pendingRemoval.delete(removal));
          throw new LabError("creation-uncertain", 503);
        }
        job.sandbox_id = guest.id;
        await this.store.attach(job, guest.id);
        job.creating = false;
        await guard();
        await this.store.progress(job, "preparing");
        image = await bounded(guest.prepare(signal), signal);
      }
      await guard();
      await this.store.progress(job, "checking");
      const verdict = await bounded(
        guest.verify(project, assignment.check, signal, assignment.interaction, assignment.storage),
        signal,
      );
      await guard();
      if (verdict.passed) {
        const verified = { project, image, screenshots: verdict.screenshots };
        return {
          ...verified,
          revision: receipt(scopeOf(job), attempt, assignment.check, verified, assignment.storage),
        };
      }
      failure = verdict.reason;
      assignment.previous = project;
      await this.store.progress(job, "retry", failure);
    }
    throw new LabError("checks-failed", 409);
  }
}
