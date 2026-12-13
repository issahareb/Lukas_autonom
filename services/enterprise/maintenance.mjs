import { randomUUID } from "node:crypto";
const number = (n) => Number(n).toLocaleString("de-DE");
const month = "date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";
const total =
  "COALESCE(sum((usage->>'rein')::bigint+(usage->>'raus')::bigint),0)";
const sumWhen = (predicate) =>
  "COALESCE(sum((usage->>'rein')::bigint+(usage->>'raus')::bigint) FILTER(WHERE " +
  predicate +
  "),0)";
export async function checkCapacity(q, agent) {
  const {
    rows: [r],
  } = await q(
    `SELECT paused,tokens FROM enterprise_control LEFT JOIN enterprise_caps ON agent=$1`,
    [agent],
  );
  if (r.paused) throw Error("paused");
  if (r.tokens) {
    const {
      rows: [s],
    } = await q(
      `SELECT ${total} AS amount,count(*) FILTER(WHERE usage IS NULL) AS missing FROM enterprise_steps WHERE status='received' AND agent=$1 AND created_at>=${month}`,
      [agent],
    );
    if (+s.missing || +s.amount >= +r.tokens) throw Error("monthly");
  }
}
export async function report(q, info) {
  const {
    rows: [control],
  } = await q(
    "SELECT paused,version,backup_seen,coalesce(backup_seen>now()-interval '3 minutes',false) AS backup_ready FROM enterprise_control",
  );
  const {
    rows: [jobs],
  } = await q(
    "SELECT count(*) FILTER(WHERE state='running')::int AS running,count(*) FILTER(WHERE state='queued')::int AS queued,count(*) FILTER(WHERE state='failed' AND created_at>=now()-interval '24 hours')::int AS failed FROM enterprise_jobs",
  );
  const { rows: usage } =
    await q(`SELECT agent,operation, count(*)::int AS calls,count(*) FILTER(WHERE usage IS NULL)::int AS missing,
 ${sumWhen("created_at>=now()-interval '24 hours'")} AS today,
 ${sumWhen("created_at<now()-interval '24 hours' AND created_at>=now()-interval '48 hours'")} AS previous,
 ${sumWhen("created_at>=" + month)} AS monthly
 FROM enterprise_steps WHERE status='received' AND created_at>=least(${month},now()-interval '48 hours') GROUP BY agent,operation ORDER BY today DESC`);
  const {
    rows: [reviews],
  } = await q(`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE passed)::int AS accepted,
    count(*) FILTER(WHERE NOT passed)::int AS rejected,
    coalesce(sum(tokens),0) AS tokens FROM lukas_review_log WHERE created_at>now()-interval '30 days'`);
  const {
    rows: [risk],
  } = await q(
    "SELECT count(*)::int AS uncertain FROM enterprise_jobs WHERE state='uncertain'",
  );
  const { rows: caps } = await q(
    "SELECT agent,tokens FROM enterprise_caps ORDER BY agent",
  );
  const { rows: backups } = await q(
    "SELECT id,created_at,bytes,verified_at,restored_at FROM enterprise_snapshots ORDER BY created_at DESC LIMIT 10",
  );
  const { rows: versions } = await q(
    "SELECT id,agent,created_at FROM enterprise_profile_versions ORDER BY id DESC LIMIT 40",
  );
  const { rows: actions } = await q(
    "SELECT payload,applied,task FROM enterprise_changes WHERE applied IS NOT NULL ORDER BY applied DESC LIMIT 10",
  );
  const { rows: channels } = await q(
    "SELECT channel,max(finished_at) FILTER(WHERE status='completed') AS success,max(finished_at) FILTER(WHERE status='failed') AS failure FROM enterprise_runs WHERE channel IN ('slack','teams','web') GROUP BY channel",
  );
  return {
    checked: new Date(),
    reviews: {
      ...reviews,
      ...risk,
      enabled: process.env.ENTERPRISE_SUPERVISION === "true",
      configured: !!process.env.ENTERPRISE_REVIEW_MODELS?.trim(),
    },
    release: info.release,
    configured: { ...info.connections, slack: info.slack },
    models: info.models,
    control,
    jobs,
    usage,
    caps,
    backups,
    versions,
    actions,
    channels,
  };
}
export function diagnose(question, s) {
  const query = question.toLowerCase();
  if (/backup|sicherun|wiederherstell/.test(query)) {
    const b = s.backups[0];
    return b
      ? "Letzte Datenbanksicherung vom " +
          new Date(b.created_at).toLocaleString("de-DE", { timeZone: "UTC" }) +
          " UTC. " +
          (b.restored_at
            ? "Wiederherstellung in separater Datenbank geprüft."
            : "Eine Wiederherstellungsprobe steht noch aus.")
      : "Keine Datenbanksicherung nachgewiesen. Im Betriebsleitfaden die Sicherung und anschließend die Wiederherstellungsprobe ausführen.";
  }
  if (/token|verbrauch|kosten|budget/.test(query)) {
    const sum = (k) => s.usage.reduce((a, x) => a + Number(x[k]), 0);
    const peak = s.usage
      .slice()
      .sort((a, b) => b.today - b.previous - (a.today - a.previous))[0];
    if (!peak)
      return "Keine Modellbelege für die Vergleichszeiträume vorhanden.";
    return (
      "Letzte 24 Stunden: " +
      number(sum("today")) +
      " gemessene Tokens. 24 Stunden davor: " +
      number(sum("previous")) +
      ". " +
      (peak.today - peak.previous > 0
        ? "Größter Anstieg bei " +
          peak.agent +
          " mit " +
          peak.operation +
          " (+" +
          number(peak.today - peak.previous) +
          "). Prüfe die Aufträge und Werkzeugrunden im Cockpit."
        : "Kein Anstieg je Agent und Modell erkennbar.") +
      (sum("missing") ? " Achtung, es fehlen Verbrauchsbelege." : "")
    );
  }
  const k =
    Object.keys(s.configured).find((k) => query.includes(k)) ||
    (/postfach|e-mail|imap/.test(query) ? "mail" : null);
  if (k) {
    const last = s.channels.find((x) => x.channel === k);
    const help = {
      teams:
        "Prüfe Entra-Anmeldung, Bot-Zuordnung, persönlichen Chat und den Rückkanal. Teste anschließend eine Direktnachricht.",
      slack: "Prüfe Workspace, Signaturschlüssel, Mitglieds-ID und Rückkanal.",
      mail: "Prüfe die persönliche IMAP-Zuordnung und die Autorisierung des Postfachs.",
    };
    return (
      (s.configured[k]
        ? "Konfiguration vorhanden. Das belegt keine Erreichbarkeit. "
        : "Konfiguration fehlt oder ist unvollständig. ") +
      (last?.success
        ? "Letzter erfolgreicher Agentenlauf: " +
          new Date(last.success).toISOString() +
          ". "
        : "") +
      (help[k] || "Prüfe die freigegebenen Quellen und Zugangsdaten.")
    );
  }
  if (/modell|llm/.test(query))
    return (
      "Freigegeben: " +
      (s.models.join(", ") || "kein Modell") +
      ". Im Cockpit unter „Agent konfigurieren“ wählst Du die erlaubten Modelle. Neue Anbieter zuerst über die Betreiberkonfiguration freigeben, Zugang außerhalb des Chats hinterlegen und mit einer unkritischen Testfrage prüfen."
    );
  if (/agent|skill/.test(query))
    return "Wähle im Chat eine vorhandene Rolle. Öffne im Cockpit „Agent konfigurieren“, passe Anweisung, Modell und SKILL.md an und prüfe die Freigaben unter Team. Eine zusätzliche eigenständige Rolle erfordert eine Erweiterung des Rollenkatalogs.";
  if (/status|system|dienst|mac|erreich|laufzeit|fehler/.test(query))
    return (
      "Die Anwendung und PostgreSQL antworten. Modellaufrufe sind " +
      (s.control.paused ? "pausiert" : "freigegeben") +
      ". " +
      s.jobs.queued +
      " Aufträge warten, " +
      s.jobs.running +
      " laufen. " +
      s.jobs.failed +
      " fehlgeschlagene Aufträge aus den letzten 24 Stunden. Host und externe Dienste müssen separat geprüft werden."
    );
  return "Ich kann Status, Teams, Slack, Postfach, Tokens, Modelle, Skills und Backups prüfen oder erklären. Zu dieser Frage liegt kein Prüfverfahren vor.";
}
export function proposal(p, agents) {
  if (p.action === "backup") return { action: "backup" };
  if (
    p.action === "drill" &&
    typeof p.snapshot === "string" &&
    /^[a-f0-9-]{36}$/.test(p.snapshot)
  )
    return { action: "drill", snapshot: p.snapshot };
  if (p.action === "pause" || p.action === "resume")
    return { action: p.action };
  if (
    p.action === "budget" &&
    (agents.includes(p.agent) || p.agent === "maintenance") &&
    Number.isSafeInteger(p.tokens) &&
    p.tokens >= 0 &&
    p.tokens <= 1000000000
  )
    return { action: p.action, agent: p.agent, tokens: p.tokens };
  if (
    p.action === "restoreProfile" &&
    /^[1-9][0-9]{0,16}$/.test(String(p.versionId)) &&
    agents.includes(p.agent)
  )
    return { action: p.action, agent: p.agent, versionId: String(p.versionId) };
  throw Error("Unknown action");
}
export async function change(c, user, session, p, agents, restore) {
  const {
    rows: [control],
  } = await c.query("SELECT version FROM enterprise_control FOR UPDATE");
  if (
    !(
      await c.query(
        "SELECT FROM enterprise_sessions s JOIN enterprise_users u ON u.id=s.user_id WHERE u.id=$1 AND role='owner' AND active AND expires_at>now() AND digest=$2 AND expires>now() FOR SHARE",
        [user.id, session],
      )
    ).rowCount
  )
    throw Error("Owner required");
  if (p.mode === "preview") {
    const payload = proposal(p, agents),
      id = randomUUID();
    const {
      rows: [row],
    } = await c.query(
      "INSERT INTO enterprise_changes(id,owner_id,session_digest,version,payload,expires) VALUES($1,$2,$3,$4,$5,now()+interval '5 minutes') RETURNING id,payload,expires",
      [id, user.id, session, control.version, payload],
    );
    return row;
  }
  if (p.mode !== "confirm" || p.confirm !== true)
    throw Error("Confirmation missing");
  const {
    rows: [row],
  } = await c.query(
    "UPDATE enterprise_changes SET applied=now() WHERE id=$1 AND owner_id=$2 AND session_digest=$3 AND version=$4 AND applied IS NULL AND expires>now() RETURNING payload",
    [p.id, user.id, session, control.version],
  );
  if (!row) return null;
  const a = proposal(row.payload, agents);
  if (["backup", "drill"].includes(a.action)) {
    if (
      a.action === "drill" &&
      !(
        await c.query("SELECT FROM enterprise_snapshots WHERE id=$1", [
          a.snapshot,
        ])
      ).rowCount
    )
      throw Error("Missing snapshot");
    if (
      !(
        await c.query(
          "SELECT FROM enterprise_control WHERE backup_seen>now()-interval '3 minutes'",
        )
      ).rowCount
    )
      throw Error("Worker not connected");
    await c.query("UPDATE enterprise_changes SET task='queued' WHERE id=$1", [
      p.id,
    ]);
  } else if (a.action === "restoreProfile") await restore(c, a);
  else if (a.action === "budget") {
    if (a.tokens)
      await c.query(
        "INSERT INTO enterprise_caps VALUES($1,$2) ON CONFLICT(agent) DO UPDATE SET tokens=EXCLUDED.tokens",
        [a.agent, a.tokens],
      );
    else await c.query("DELETE FROM enterprise_caps WHERE agent=$1", [a.agent]);
  } else
    await c.query("UPDATE enterprise_control SET paused=$1", [
      a.action === "pause",
    ]);
  await c.query("UPDATE enterprise_control SET version=version+1");
  await c.query(
    "INSERT INTO enterprise_events(user_id,agent,event) VALUES($1,$2,$3)",
    [user.id, a.agent || "system", "confirmed_" + a.action],
  );
  return { ok: true };
}
