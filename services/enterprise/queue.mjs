import { enabled, required, supervise, transition } from "./supervision.mjs";
import { replyTeams } from "./teams.mjs";
import {
  randomUUID,
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { allowed } from "./sources.mjs";

// A Slack response URL is a short-lived bearer credential. Bind it to one job.
function cipher(id, iv, encrypt) {
  const key = Buffer.from(process.env.ENTERPRISE_QUEUE_KEY ?? "", "base64");
  if (key.length !== 32) throw Error("Queue key required");
  const c = (encrypt ? createCipheriv : createDecipheriv)(
    "aes-256-gcm",
    key,
    iv,
  );
  c.setAAD(Buffer.from(id));
  return c;
}
function seal(id, url) {
  const iv = randomBytes(12),
    c = cipher(id, iv, true);
  return Buffer.concat([iv, c.update(url), c.final(), c.getAuthTag()]).toString(
    "base64",
  );
}
function open(id, encoded) {
  const b = Buffer.from(encoded, "base64"),
    c = cipher(id, b.subarray(0, 12), false);
  c.setAuthTag(b.subarray(-16));
  return Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString();
}
export function queue({
  limits,
  q,
  transaction,
  run,
  policy,
  getUser,
  workspace,
  models,
}) {
  async function add(
    user,
    {
      agent,
      query,
      due,
      deadline,
      priority = 0,
      requestId,
      dependency,
      criterion = null,
      approval = false,
      repeatMinutes = null,
      model = "auto",
    },
    delivery,
  ) {
    if (
      !allowed(user, agent) ||
      typeof query !== "string" ||
      !query.trim() ||
      query.length > 2000 ||
      !Number.isInteger(priority) ||
      priority < 0 ||
      priority > 3 ||
      !(model === "auto" || models.includes(model))
    )
      throw Error("Invalid task");
    if (
      ![null, "source", "screenshot"].includes(criterion) ||
      typeof approval !== "boolean"
    )
      throw Error("Invalid goal");
    if (
      repeatMinutes !== null &&
      (!Number.isInteger(repeatMinutes) ||
        repeatMinutes < 15 ||
        repeatMinutes > 525600 ||
        delivery)
    )
      throw Error("Invalid interval");
    const id = randomUUID();
    return transaction(async (c) => {
      const {
        rows: [{ version }],
      } = await c.query(
        "SELECT policy_version AS version FROM enterprise_users WHERE id=$1 AND active AND expires_at>now() AND $2=ANY(agents) FOR SHARE",
        [user.id, agent],
      );
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [user.id]);
      const digest = createHash("sha256")
        .update(
          JSON.stringify([
            agent,
            query,
            due,
            deadline,
            priority,
            dependency,
            criterion,
            approval,
            repeatMinutes,
            model,
          ]),
        )
        .digest("hex");
      if (requestId) {
        const {
          rows: [prev],
        } = await c.query(
          "SELECT payload,job_id FROM enterprise_requests WHERE key=$1 AND user_id=$2",
          [requestId, user.id],
        );
        if (prev) {
          if (digest !== prev.payload)
            throw Error("Conflicting idempotency key");
          return prev.job_id;
        }
      }
      if (
        user.policyVersion !== version ||
        (delivery && delivery.version !== version)
      )
        throw Error("Identity changed");
      if (
        delivery &&
        !(
          await c.query(
            "INSERT INTO enterprise_slack_receipts(signature) VALUES($1) ON CONFLICT DO NOTHING",
            [delivery.signature],
          )
        ).rowCount
      )
        return null;
      const pending = await c.query(
        "SELECT FROM enterprise_jobs WHERE user_id=$1 AND state IN ('queued','paused','running','waiting_approval','retry_at') LIMIT 100",
        [user.id],
      );
      if (pending.rowCount >= 100) throw Error("Queue full");
      if (
        dependency &&
        !(
          await c.query(
            "SELECT FROM enterprise_jobs WHERE user_id=$1 AND id=$2",
            [user.id, dependency],
          )
        ).rowCount
      )
        throw Error("Invalid dependency");
      await c.query(
        `INSERT INTO enterprise_jobs(id,user_id,agent,query,channel,version,model,due,deadline,priority,dependency,state,callback,repeat_minutes,criterion)
     VALUES($1,$2,$3,$4,$5,$6,$7,coalesce($8,now()),$9,$10,$11,$14,$12,$13,$15)`,
        [
          id,
          user.id,
          agent,
          query,
          delivery?.channel ?? "scheduler",
          version,
          model,
          due,
          deadline,
          priority,
          dependency || null,
          delivery ? seal(id, delivery.url) : null,
          repeatMinutes,
          approval ? "waiting_approval" : "queued",
          criterion,
        ],
      );
      if (requestId)
        await c.query("INSERT INTO enterprise_requests VALUES($1,$2,$3,$4)", [
          user.id,
          requestId,
          digest,
          id,
        ]);
      await c.query("SELECT pg_notify('lukas_jobs','wake')");
      return id;
    });
  }
  async function control(user, { id, action }) {
    if (action === "now")
      return (
        await q(
          "UPDATE enterprise_jobs SET due=now() WHERE id=$1 AND user_id=$2 AND state='queued'",
          [id, user.id],
        )
      ).rowCount;
    const next = {
      approve: "queued",
      pause: "paused",
      resume: "queued",
      cancel: "canceled",
    };
    if (!Object.hasOwn(next, action)) throw Error("Unknown action");
    const from =
      action === "approve"
        ? ["waiting_approval"]
        : action === "pause"
          ? ["queued"]
          : action === "resume"
            ? ["paused"]
            : ["queued", "running", "paused", "waiting_approval", "retry_at"];
    return (
      await q(
        "UPDATE enterprise_jobs SET state=$3,approval_at=CASE WHEN state='waiting_approval' AND $3='queued' THEN now() ELSE approval_at END,callback=CASE WHEN $3='canceled' THEN null ELSE callback END WHERE id=$1 AND user_id=$2 AND state=ANY($4) RETURNING id",
        [id, user.id, next[action], from],
      )
    ).rowCount;
  }
  async function tick() {
    if (!(await workspace())) return;
    await q(
      "UPDATE enterprise_jobs SET state='queued' WHERE state='retry_at' AND due<=now()",
    );
    // A committed draft is resumable. An ambiguous model call or delivery is not.
    await q(
      "UPDATE enterprise_jobs j SET state='queued',lease=null WHERE state='running' AND lease<=now() AND attempts<4 AND EXISTS(SELECT FROM enterprise_checkpoints c WHERE c.job=j.id AND c.run_id=j.run_id AND c.phase IN ('ready','approved','blocked'))",
    );
    // Never replay potentially billed work or an ambiguous external delivery.
    await q(
      "UPDATE enterprise_jobs SET state=CASE WHEN run_id IS NULL AND attempts<4 THEN 'retry_at' ELSE 'uncertain' END, due=now()+interval '30 seconds', last_error='lease_expired',callback=CASE WHEN run_id IS NULL AND attempts<4 THEN callback ELSE null END WHERE state='running' AND lease<=now()",
    );
    await q(
      "UPDATE enterprise_jobs SET state='failed',callback=null WHERE state IN ('queued','paused','waiting_approval','retry_at') AND deadline<=now()",
    );
    await q(
      "UPDATE enterprise_jobs j SET state='blocked' FROM enterprise_jobs d WHERE j.state='queued' AND j.dependency=d.id AND d.state IN ('failed','uncertain','blocked','canceled')",
    );
    const {
      rows: [job],
    } =
      await q(`UPDATE enterprise_jobs SET state='running',attempts=attempts+1,started_at=now(),lease=now()+interval '60 seconds'
   WHERE id=(SELECT j.id FROM enterprise_jobs j WHERE j.state='queued' AND NOT (SELECT paused FROM enterprise_control) AND j.due<=now() AND
    (j.dependency IS NULL OR EXISTS(SELECT FROM enterprise_jobs d WHERE d.id=j.dependency AND d.state='completed'))
    ORDER BY (priority+floor(extract(epoch FROM (now()-due))/600)) DESC,
    (SELECT max(h.started_at) FROM enterprise_jobs h WHERE h.user_id=j.user_id) NULLS FIRST,
    deadline NULLS LAST,due,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`);
    if (!job) return;
    const timer = setInterval(
      () =>
        q(
          "UPDATE enterprise_jobs SET lease=now()+interval '60 seconds' WHERE id=$1 AND state='running' AND lease>now() AND attempts=$2",
          [job.id, job.attempts],
        ).catch(() => {}),
      15000,
    );
    try {
      const user = await getUser(job.user_id);
      if (
        !allowed(user, job.agent) ||
        !(await workspace()) ||
        (await policy(job.user_id)) !== job.version
      )
        throw Error("Revoked");
      const saved = job.run_id
        ? (
            await q(
              "SELECT draft,phase FROM enterprise_checkpoints WHERE job=$1 AND run_id=$2 AND phase IN ('ready','approved','blocked')",
              [job.id, job.run_id],
            )
          ).rows[0]
        : null;
      if (job.run_id && !saved) throw Error("Unsafe replay");
      const answer =
        saved?.draft ??
        (await run(user, job.agent, job.query, job.model, job.channel, job));
      if (
        !allowed(await getUser(job.user_id), job.agent) ||
        (await policy(job.user_id)) !== job.version ||
        !(await workspace())
      )
        throw Error("Revoked");
      if (answer.retry && job.attempts < 4) {
        await q(
          "UPDATE enterprise_jobs SET state='retry_at',last_error='capacity',due=now()+make_interval(secs=>$2),lease=null WHERE id=$1 AND state='running' AND run_id IS NULL AND attempts=$3",
          [job.id, 10 * 2 ** job.attempts, job.attempts],
        );
        return;
      }
      let status = answer.blocked
        ? "blocked"
        : answer.error
          ? "failed"
          : "completed";
      if (!answer.error && job.criterion) {
        const evidence =
          job.criterion === "source"
            ? await q("SELECT FROM enterprise_run_sources WHERE run_id=$1", [
                answer.id,
              ])
            : await q(
                "SELECT FROM enterprise_artifacts WHERE run_id=$1 AND user_id=$2 AND kind='image/jpeg' AND version=$3",
                [answer.id, user.id, job.version],
              );
        if (!evidence.rowCount) status = "blocked";
      }
      if (status === "completed") {
        if (saved?.phase === "blocked") status = "blocked";
        else if (saved?.phase !== "approved") {
          if (enabled && required(job)) {
            if (
              !(await supervise(
                { q, transaction, models, limits, workspace },
                job,
                answer,
              ))
            )
              status = "blocked";
          } else await transition(q, job, "ready", "approved");
        }
      }
      const output =
        status === "completed"
          ? answer.answer
          : status === "blocked"
            ? "Ergebnis gesperrt. Bitte Nachweise und Freigaben prüfen."
            : "Auftrag fehlgeschlagen.";
      if (job.callback && status === "completed") {
        if (!(await workspace())) throw Error("Workspace expired");
        await transition(q, job, "approved", "sending");
        if (
          !(
            await q(
              "SELECT FROM enterprise_jobs WHERE id=$1 AND state='running' AND lease>now() AND deadline>now()",
              [job.id],
            )
          ).rowCount
        )
          throw Error("Expired");
        const text = String(output)
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
          .slice(0, 2900);
        const res =
          job.channel === "teams"
            ? await replyTeams(open(job.id, job.callback), text)
            : await fetch(open(job.id, job.callback), {
                method: "POST",
                redirect: "error",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  response_type: "ephemeral",
                  text,
                  mrkdwn: false,
                  unfurl_links: false,
                  unfurl_media: false,
                }),
                signal: AbortSignal.timeout(8000),
              });
        if (!res.ok) throw Error("Callback failed");
      }
      await q(
        `WITH done AS (
    UPDATE enterprise_jobs SET state=$2,result=$3,callback=null
    WHERE id=$1 AND attempts=$5 AND state='running' AND lease>now() AND (deadline IS NULL OR deadline>now()) AND version=(SELECT policy_version FROM enterprise_users WHERE id=enterprise_jobs.user_id AND active AND expires_at>now()) RETURNING *)
    INSERT INTO enterprise_jobs(id,user_id,agent,query,channel,version,model,due,deadline,priority,state,repeat_minutes,criterion)
    SELECT $4,user_id,agent,query,channel,version,model,now()+make_interval(mins=>repeat_minutes),deadline,priority,CASE WHEN approval_at IS NULL THEN 'queued' ELSE 'waiting_approval' END,repeat_minutes,criterion
    FROM done WHERE state='completed' AND repeat_minutes IS NOT NULL AND
    (deadline IS NULL OR deadline>now()+make_interval(mins=>repeat_minutes))`,
        [job.id, status, output, randomUUID(), job.attempts],
      );
    } catch {
      await q(
        "UPDATE enterprise_jobs SET state='uncertain',callback=null WHERE id=$1 AND attempts=$2 AND state='running'",
        [job.id, job.attempts],
      );
    } finally {
      clearInterval(timer);
    }
  }
  let busy = false;
  async function wake() {
    if (busy) return;
    busy = true;
    try {
      await tick();
    } catch {
      console.error("Queue check failed");
    } finally {
      busy = false;
    }
  }
  setInterval(wake, 10000).unref();
  return { add, control, wake };
}
