// SPDX-License-Identifier: AGPL-3.0-only
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";

type Choice = {
  name: string;
  sha256: string;
  bytes: number;
  folder: string;
  revision: string;
};
const models = new Set(["moss", "qwen", "sdxl", "krea", "kroma"]);
type Job = {
  action?: "bundle" | "template";
  key?: string;
  files?: number;
  id: string;
  link: string;
  phase: string;
  expires: number;
  choices: Choice[];
  worker?: string;
  selected?: Choice;
  reason?: string;
  filename?: string;
};
const terminal = new Set([
  "failed",
  "installed",
  "present",
  "unknown",
  "verified",
  "saved",
]);
const reasons = new Set([
  "storage",
  "invalid",
  "source",
  "integrity",
  "blocked",
  "connection",
  "unsupported",
  "conflict",
]);
const folders = new Set([
  "checkpoints",
  "loras",
  "diffusion_models",
  "vae",
  "text_encoders",
]);
const minute = 60_000;
function validLink(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 600 &&
    /^https:\/\/(?:huggingface\.co\/[\w.-]+\/[\w.-]+(?:\/(?:blob|resolve)\/[\w.-]+\/[\w.\/-]+\.safetensors(?:\?download=true)?)?|civitai\.com\/(?:models\/\d+(?:\/[\w-]+)?(?:\?modelVersionId=\d+)?|api\/download\/models\/\d+))\/?$/.test(
      value,
    ) &&
    !value.includes("..") &&
    !value.includes("/./")
  );
}
function choice(c: Choice) {
  return (
    c &&
    typeof c.name === "string" &&
    /^[\w .()+-]{1,140}\.safetensors$/.test(c.name) &&
    typeof c.sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(c.sha256) &&
    typeof c.revision === "string" &&
    /^(?:[0-9a-f]{40}|\d{1,15})$/.test(c.revision) &&
    Number.isSafeInteger(c.bytes) &&
    c.bytes > 8 &&
    c.bytes <= 32 * 2 ** 30 &&
    folders.has(c.folder)
  );
}
async function policy() {
  const { loadEmergencyStop } = await import("./lib/emergency-stop");
  const { autoStartBlocked } = await import("./lib/emergency-stop-state");
  const { checkDailyBudget } = await import("./lib/daily-budget");
  return (
    !(await loadEmergencyStop()).aktiv &&
    !autoStartBlocked() &&
    (await checkDailyBudget()).weiter
  );
}

// Personal, single API replica. No leases survive a restart and no lost request is replayed.
export function modelImport(allowed = policy, clock = Date.now) {
  let job: Job | undefined;
  let lastSeen = -Infinity;
  let paired = "";
  let until = 0;
  let generation = 0;
  let ready: string[] = [];
  let currentWorker = "";
  function reset() {
    generation++;
    ready = [];
    currentWorker = "";
    paired = "";
    until = 0;
    lastSeen = -Infinity;
    job = undefined;
  }
  return async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const agent = req.path.endsWith("/worker");
    const owner = process.env.LUKAS_API_TOKEN?.trim();
    const fixed = process.env.COMFY_IMPORT_TOKEN;
    const mode = process.env.COMFY_IMPORT_ENABLED;
    // Without a fixed key only a logged-in owner can opt into a temporary pairing.
    if (
      !owner ||
      (mode !== undefined && mode !== "1") ||
      (fixed !== undefined &&
        (mode !== "1" || !/^[a-f0-9]{64}$/.test(fixed) || fixed === owner))
    )
      return void res.sendStatus(503);
    if (paired && clock() >= until) reset();
    const version = generation;
    const auth = req.headers.authorization ?? "";
    if (agent) {
      const token = /^Bearer ([a-f0-9]{64})$/.exec(auth)?.[1];
      if (!token || token === owner || (!fixed && !paired))
        return void res.sendStatus(401);
      // The service credential and the owner credential are separate. A temporary
      // Pod proves possession of a random 32-byte key bound to this purpose.
      const presented = Buffer.from(token, "hex");
      const valid = fixed
        ? timingSafeEqual(presented, Buffer.from(fixed, "hex"))
        : timingSafeEqual(
            createHmac("sha256", presented)
              .update("lukas/comfy/pairing/v1")
              .digest(),
            Buffer.from(paired, "hex"),
          );
      if (!valid) return void res.sendStatus(401);
    } else {
      const expected = Buffer.from("Bearer " + owner),
        actual = Buffer.from(auth);
      if (
        expected.length !== actual.length ||
        !timingSafeEqual(expected, actual)
      )
        return void res.sendStatus(401);
    }
    if (
      !req.is("application/json") ||
      !req.body ||
      typeof req.body.op !== "string"
    )
      return void res.sendStatus(400);
    const b = req.body;
    const op = b.op;
    const now = clock();
    if (job && now >= job.expires) {
      if (terminal.has(job.phase)) job = undefined;
      else {
        job.phase = "unknown";
        job.expires = now + 30 * minute;
      }
    }
    const online = () => clock() - lastSeen < 25_000;
    const snapshot = () =>
      res.json({
        ready: online() ? ready : [],
        online: online(),
        pairing: fixed ? "managed" : paired ? "paired" : "available",
        job: job
          ? {
              id: job.id,
              files: job.files,
              key: job.key,
              action: job.action,
              phase: job.phase,
              link: job.link,
              choices: job.choices,
              selected: job.selected,
              reason: job.reason,
              filename: job.filename,
            }
          : null,
      });
    if (!agent && op === "status") return void snapshot();
    if (!agent && op === "disconnect" && !fixed) {
      if (job?.phase === "publishing") return void res.sendStatus(409);
      reset();
      return void snapshot();
    }
    if (!agent && op === "cancel") {
      if (!job || b.id !== job.id || job.phase === "publishing")
        return void res.sendStatus(409);
      job = undefined;
      return void snapshot();
    }
    if (
      agent &&
      (typeof b.worker !== "string" || !/^[a-f0-9]{32}$/.test(b.worker))
    )
      return void res.sendStatus(400);
    if (agent && op === "poll") {
      if (currentWorker !== b.worker && job && !terminal.has(job.phase))
        return void res.sendStatus(409);
      currentWorker = b.worker;
      ready = Array.isArray(b.ready)
        ? b.ready
            .filter((k: unknown) => typeof k === "string" && models.has(k))
            .slice(0, 5)
        : [];
      lastSeen = now;
      if (!job || !["requested", "approved"].includes(job.phase))
        return void res.sendStatus(204);
    }
    if (agent && op === "finish") {
      if (
        !job ||
        job.worker !== b.worker ||
        job.id !== b.id ||
        terminal.has(job.phase)
      )
        return void res.sendStatus(409);
      if (
        job.phase === "installing" &&
        ((job.action === "bundle" && b.phase === "verified") ||
          (job.action === "template" && b.phase === "saved"))
      ) {
        job.phase = b.phase;
        if (job.key && job.phase === "verified" && !ready.includes(job.key))
          ready = job.key === "all" ? Array.from(models) : [...ready, job.key];
      } else if (b.phase === "failed" && reasons.has(b.reason)) {
        job.phase = "failed";
        job.reason = b.reason;
      } else if (
        job.phase === "publishing" &&
        (b.phase === "installed" || b.phase === "present") &&
        b.filename === job.selected?.sha256 + ".safetensors"
      ) {
        job.phase = b.phase;
        job.filename = b.filename;
      } else return void res.sendStatus(409);
      job.expires = now + 30 * minute;
      return void res.sendStatus(204);
    }
    try {
      if (
        !["standard", "global"].includes(
          process.env.LUKAS_MODEL_PRIVACY?.trim().toLowerCase() ?? "standard",
        ) ||
        !(await allowed())
      )
        return void res.sendStatus(403);
    } catch {
      return void res.sendStatus(503);
    }
    if (version !== generation || (paired && clock() >= until))
      return void res.sendStatus(409);
    if (!agent && op === "pair" && !paired && !fixed) {
      if (
        typeof b.fingerprint !== "string" ||
        !/^[a-f0-9]{64}$/.test(b.fingerprint) ||
        b.confirm !== true
      )
        return void res.sendStatus(400);
      reset();
      paired = b.fingerprint;
      until = clock() + 12 * 60 * minute;
      return void snapshot();
    }
    if (job && clock() >= job.expires) return void res.sendStatus(409);
    if (!agent) {
      if (op === "bundle" || op === "template") {
        if (!online() || (job && !terminal.has(job.phase)))
          return void res.sendStatus(409);
        if (
          !(models.has(b.key) || (op === "bundle" && b.key === "all")) ||
          b.confirm !== true
        )
          return void res.sendStatus(400);
        if (
          Object.keys(b).some((k) => !["op", "key", "confirm"].includes(k)) ||
          (op === "template" && !ready.includes(b.key))
        )
          return void res.sendStatus(400);
        if (op === "bundle")
          ready = b.key === "all" ? [] : ready.filter((x) => x !== b.key);
        job = {
          id: randomUUID(),
          worker: currentWorker,
          phase: "approved",
          choices: [],
          link: "",
          action: op,
          key: b.key,
          expires: clock() + minute,
        };
      } else if (op === "inspect") {
        if (!validLink(b.link)) return void res.sendStatus(400);
        if (!online() || (job && !terminal.has(job.phase)))
          return void res.sendStatus(409);
        job = {
          id: randomUUID(),
          link: b.link,
          phase: "requested",
          choices: [],
          expires: now + 2 * minute,
        };
      } else if (op === "approve") {
        if (!online() || !job || b.id !== job.id || job.phase !== "review")
          return void res.sendStatus(409);
        const item = job.choices.find((c) => c.sha256 === b.sha256);
        if (!item || !folders.has(b.folder) || b.confirm !== true)
          return void res.sendStatus(400);
        job.selected = { ...item, folder: b.folder };
        job.phase = "approved";
        job.expires = now + minute;
      } else return void res.sendStatus(400);
      return void snapshot();
    }
    if (!job) return void res.sendStatus(409);
    if (op === "poll" && job.phase === "requested") {
      job.worker = b.worker;
      job.phase = "inspecting";
      return void res.json({ action: "inspect", id: job.id, link: job.link });
    }
    if (b.worker !== job.worker) return void res.sendStatus(409);
    if (op === "poll" && job.phase === "approved") {
      job.phase = "installing";
      if (job.action) {
        job.expires = clock() + 2 * minute;
        return void res.json({
          action: job.action,
          id: job.id,
          key: job.key,
        });
      }
      job.expires = now + 2 * minute;
      return void res.json({
        action: "install",
        id: job.id,
        selected: job.selected,
      });
    }
    if (b.id !== job.id) return void res.sendStatus(409);
    if (
      op === "progress" &&
      job.phase === "installing" &&
      job.action &&
      Number.isInteger(b.files) &&
      b.files >= 0 &&
      b.files <= 11
    ) {
      job.files = b.files;
      job.expires = clock() + 2 * minute;
    } else if (op === "offer" && job.phase === "inspecting") {
      const a = b.choices;
      if (
        !Array.isArray(a) ||
        !a.length ||
        a.length > 50 ||
        !a.every(choice) ||
        new Set(a.map((c) => c.sha256)).size !== a.length
      )
        return void res.sendStatus(400);
      job.choices = a.map(
        ({ name, bytes, sha256, folder, revision }: Choice) => ({
          name,
          bytes,
          sha256,
          folder,
          revision,
        }),
      );
      job.phase = "review";
      job.expires = now + 10 * minute;
    } else if (
      (op === "heartbeat" || op === "publish") &&
      job.phase === "installing" &&
      !!job.selected &&
      b.sha256 === job.selected.sha256
    ) {
      if (op === "publish") job.phase = "publishing";
      job.expires = now + 2 * minute;
    } else return void res.sendStatus(409);
    lastSeen = clock();
    return void res.sendStatus(204);
  };
}
