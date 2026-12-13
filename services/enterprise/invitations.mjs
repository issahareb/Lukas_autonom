import { sso } from "./identity.mjs";
import crypto from "node:crypto";
const env = process.env;
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export async function invite({
  transaction,
  q,
  profile,
  limit,
  renew = false,
}) {
  const { id, name, role, agents, email } = profile;
  if (
    email &&
    (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ||
      email.length > 254 ||
      !env.ENTERPRISE_RESEND_KEY ||
      !env.ENTERPRISE_FROM ||
      !env.ENTERPRISE_SUPPORT ||
      !/^https:\/\/[^/?#@]+$/.test(env.ENTERPRISE_URL))
  )
    throw Error("Invitation configuration incomplete");
  if (sso && !profile.entraId) throw Error("Entra ID required");
  if (profile.trial && (sso || role !== "employee" || email))
    throw Error("Test code is for manually invited employees only");
  const code = crypto.randomBytes(32).toString("base64url");
  const digest = crypto.createHash("sha256").update(code).digest("hex");
  const issued = await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(7162038)");
    if (renew) {
      const result = await c.query(
        "UPDATE enterprise_users SET token_hash=$1,issued_at=now(),activated_at=null,provider_receipt=null WHERE id=$2 AND NOT trial_48h AND active AND expires_at>now() AND issued_at<now()-interval '1 minute' RETURNING id",
        [digest, id],
      );
      if (!result.rowCount) throw Error("Rate limit");
      await c.query("DELETE FROM enterprise_sessions WHERE user_id=$1", [id]);
    } else {
      if (
        (
          await c.query(
            "select count(*)::int as n from enterprise_users where active and (expires_at>now() or (trial_48h and activated_at is null))",
          )
        ).rows[0].n >= limit
      )
        throw Error("Account limit");
      await c.query(
        "INSERT INTO enterprise_users(id,name,role,token_hash,agents,expires_at,email,entra_id,trial_48h) SELECT $1,$2,$3,$4,$5,CASE WHEN $8 THEN '-infinity'::timestamptz ELSE expires END,$6,$7,$8 FROM enterprise_workspace",
        [
          id,
          name,
          role,
          digest,
          agents,
          email || null,
          sso ? profile.entraId : null,
          profile.trial === true,
        ],
      );
    }
    return (
      await c.query(
        "UPDATE enterprise_users SET delivery=$2 WHERE id=$1 RETURNING expires_at",
        [id, email ? "pending" : "created"],
      )
    ).rows[0];
  });
  if (!email) return { id, token: sso ? undefined : code, delivery: "created" };
  const expiry =
    issued.expires_at instanceof Date
      ? issued.expires_at.toISOString()
      : "bis zum Widerruf";
  const text = [
    "Hallo " + name + ",",
    "Dein L.U.K.A.S.-Zugang (" + role + ") gilt " + expiry + ".",
    "Agenten: " + (agents.join(", ") || "keine"),
    "1. Öffne " + env.ENTERPRISE_URL,
    sso
      ? "2. Mit dem persönlichen Entra-Konto anmelden."
      : "2. Aktiviere innerhalb von 24 Stunden den persönlichen Einmalcode:",
    sso ? "" : code,
    "3. Wähle einen Agenten und stelle eine Frage.",
    "Support: " + env.ENTERPRISE_SUPPORT,
  ].join("\n\n");
  let receipt = null,
    delivery = "uncertain";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        authorization: "Bearer " + env.ENTERPRISE_RESEND_KEY,
        "content-type": "application/json",
        "Idempotency-Key": digest,
      },
      body: JSON.stringify({
        from: env.ENTERPRISE_FROM,
        to: [email],
        subject: "Deine Einladung zu L.U.K.A.S.",
        text,
        html:
          '<div style="background:#faf9ef;color:#171917;padding:30px"><strong style="background:#d4ed8a">L.U.K.A.S.</strong><p>' +
          escape(text).replaceAll("\n", "<br>") +
          "</p></div>",
      }),
    });
    if (res.ok) {
      receipt = (await res.json()).id;
      if (receipt) delivery = "accepted";
    } else if (res.status < 500) delivery = "failed";
  } catch {}
  await q(
    "UPDATE enterprise_users SET delivery=$1,provider_receipt=$2 WHERE token_hash=$3",
    [delivery, receipt, digest],
  );
  return { id, delivery };
}
