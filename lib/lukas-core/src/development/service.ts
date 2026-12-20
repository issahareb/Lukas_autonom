// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { parseStrictJson } from "../agent/strict-json";
import {
  archive,
  assertLab,
  clean,
  exact,
  LabError,
  MAX_ATTEMPTS,
  MAX_MINUTES,
  RETENTION_HOURS,
  type Edition,
} from "./project";
import { modelDraft, readPolicy, uuid, type Access } from "./policy";
import { railwayProvider } from "./railway";
import { JobStore, routeOf, verified, type Database } from "./store";
import { DevelopmentWorker } from "./worker";

export { enterpriseDeveloper } from "./policy";
export type Reply = { status: number; body: Record<string, unknown> };

function command(raw: unknown) {
  if (typeof raw !== "string") return raw;
  try {
    return parseStrictJson(raw);
  } catch {
    throw new LabError("invalid-request");
  }
}
function approval(body: Record<string, unknown>, expectedModel: string) {
  assertLab(body.model === expectedModel, "quote-changed", 409);
  const { requestId, maxMicros } = body;
  assertLab(
    typeof requestId === "string" &&
      uuid.test(requestId) &&
      typeof maxMicros === "number" &&
      Number.isSafeInteger(maxMicros) &&
      maxMicros > 0,
  );
  return { requestId, maxMicros };
}
function revisionOf(value: unknown) {
  assertLab(typeof value === "string" && /^[a-f0-9]{64}$/.test(value));
  return value;
}

export class DevelopmentService {
  private ready?: Promise<void>;
  private background = false;
  private retry?: ReturnType<typeof setTimeout>;
  constructor(
    private store: JobStore | null,
    private access: Access,
    private worker: DevelopmentWorker | null,
  ) {}

  private async init() {
    if (this.store) {
      this.ready ??= this.store.init().catch((error) => {
        this.ready = undefined;
        throw error;
      });
      await this.ready;
    }
  }

  async start() {
    clearTimeout(this.retry);
    this.background = true;
    try {
      await this.init();
      if (this.background) this.worker?.start();
    } catch (error) {
      // A transient database outage at boot must not disable later cleanup.
      if (this.background) {
        this.retry = setTimeout(() => void this.start().catch(() => {}), 15_000);
        this.retry.unref();
      }
      throw error;
    }
  }

  async stop() {
    clearTimeout(this.retry);
    this.background = false;
    await this.worker?.stop();
  }

  async handle(owner: string, method: string, path: string, raw?: unknown): Promise<Reply> {
    try {
      assertLab(owner && (await this.access.allowed(owner)), "denied", 403);
      const root = path === "/" || path === "";
      if (!this.store || !this.worker) {
        assertLab(root && method === "GET", "disabled", 503);
        return { status: 200, body: { enabled: false, jobs: [] } };
      }
      await this.init();
      const store = this.store;
      if (root && method === "GET") {
        const jobs = await store.list(owner);
        const quote = await store.quote().catch(() => null);
        return {
          status: 200,
          body: {
            enabled: true,
            jobs,
            model: routeOf(store.policy),
            quote,
            attempts: MAX_ATTEMPTS,
            minutes: MAX_MINUTES,
            retention: RETENTION_HOURS,
          },
        };
      }
      const [, id, action, ...extra] = path.split("/");
      if (!root) assertLab(path.startsWith("/") && uuid.test(id) && extra.length === 0, "not-found", 404);
      if (!root && method === "GET" && !action) {
        const job = await store.get(owner, id);
        const ready = job.state === "review" || job.state === "accepted";
        const evidence = ready ? verified(job) : undefined;
        return {
          status: 200,
          body: {
            id,
            state: job.state,
            phase: job.phase,
            stopping: job.cancel_requested,
            attempt: job.attempt,
            error: job.error,
            failures: job.failures,
            expiresAt: job.expires_at,
            createdAt: job.created_at,
            model: job.model,
            reservation: job.reservation,
            usage: job.usage,
            brief: job.assignment.brief,
            check: job.assignment.check,
            storage: job.assignment.storage,
            interaction: job.assignment.interaction,
            feedback: job.assignment.feedback,
            result: evidence && {
              title: evidence.project.title,
              summary: evidence.project.summary,
              steps: evidence.project.steps,
              screenshots: evidence.screenshots,
              revision: evidence.revision,
              image: evidence.image,
            },
          },
        };
      }
      assertLab(method === "POST", "not-found", 404);
      const body = command(raw);
      if (root || action === "revise") {
        const withTest = root && !!body && Object.hasOwn(body, "interaction");
        const withRecords = root && !!body && Object.hasOwn(body, "storage");
        exact(
          body,
          root
            ? [
                "requestId",
                "maxMicros",
                "model",
                "brief",
                "check",
                ...(withTest ? ["interaction"] : []),
                ...(withRecords ? ["storage"] : []),
              ]
            : ["requestId", "maxMicros", "model", "revision", "feedback"],
        );
        assertLab(!withRecords || body.storage === "sqlite");
        let interaction;
        if (withTest) {
          exact(body.interaction, ["button", "outcome"]);
          interaction = {
            button: clean(body.interaction.button, 80),
            outcome: clean(body.interaction.outcome, 120),
          };
        }
        const key = approval(body, routeOf(store.policy));
        assertLab(!this.access.canRun || (await this.access.canRun(owner)), "denied", 403);
        const next = await store.submit(
          owner,
          root
            ? {
                ...key,
                brief: clean(body.brief, 3000),
                check: clean(body.check, 120, true),
                interaction,
                storage: withRecords ? "sqlite" : undefined,
              }
            : { ...key, id, revision: revisionOf(body.revision), feedback: clean(body.feedback, 1000) },
        );
        if (this.background) void this.worker.wake();
        return { status: 202, body: { id: next } };
      }
      if (action === "cancel") {
        exact(body, []);
        await store.stop(owner, id);
        this.worker.cancel(id);
        return { status: 202, body: { id } };
      }
      assertLab(action === "accept" || action === "discard" || action === "download", "not-found", 404);
      exact(body, ["revision"]);
      const revision = revisionOf(body.revision);
      if (action === "download") {
        const job = await store.get(owner, id);
        assertLab(job.state === "accepted", "accept-first", 409);
        const zip = archive(
          verified(job, revision),
          job.assignment.check,
          job.assignment.interaction,
          job.assignment.storage,
        );
        return { status: 200, body: { zip: zip.toString("base64") } };
      }
      await store.decide(owner, id, action, revision);
      return { status: 200, body: { id } };
    } catch (err) {
      return err instanceof LabError
        ? { status: err.status, body: { error: err.code } }
        : { status: 503, body: { error: "unavailable" } };
    }
  }
}

export function createDevelopmentService(pool: Database, edition: Edition, access: Access) {
  const policy = readPolicy();
  if (!policy) return new DevelopmentService(null, access, null);
  const store = new JobStore(pool, edition, policy);
  const worker = new DevelopmentWorker(store, access, modelDraft(policy, edition), railwayProvider(policy));
  return new DevelopmentService(store, access, worker);
}
