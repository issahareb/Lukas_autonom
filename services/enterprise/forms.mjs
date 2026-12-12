import { createHash } from "node:crypto";
import { allowed, connectionStatus, requestBrowser } from "./sources.mjs";
const grants = JSON.parse(process.env.ENTERPRISE_FORM_GRANTS || "[]");
const hosts = (process.env.ENTERPRISE_BROWSER_HOSTS || "")
  .split(",")
  .map((h) => h.trim());
const hash = (o) =>
  createHash("sha256").update(JSON.stringify(o)).digest("hex");
if (
  !Array.isArray(grants) ||
  new Set(grants.map((g) => g.id)).size !== grants.length
)
  throw Error("Invalid grants");
for (const g of grants) {
  const start = new URL(g.url),
    end = new URL(g.endpoint);
  if (
    !/^[a-z0-9-]{1,60}$/.test(g.id) ||
    !g.user ||
    !hosts.includes(start.hostname) ||
    start.origin !== end.origin ||
    [start, end].some(
      (u) =>
        u.username ||
        u.password ||
        u.port ||
        u.protocol !== "https:" ||
        u.hash ||
        u.search,
    ) ||
    !g.purpose ||
    !g.success ||
    !Number.isFinite(Date.parse(g.expires)) ||
    !Array.isArray(g.fields) ||
    !g.fields.length ||
    g.fields.length > 10 ||
    new Set(g.fields).size !== g.fields.length ||
    g.fields.some(
      (k) =>
        !/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(k) ||
        /pass|secret|token|payment|credit|agree|accept|terms/i.test(k),
    )
  )
    throw Error("Invalid grant policy");
}
export function formsFor(user) {
  if (!allowed(user, "computer") || !connectionStatus().computer) return [];
  return grants
    .filter((g) => g.user === user.id && Date.parse(g.expires) > Date.now())
    .map(({ id, purpose, url, endpoint, fields, expires }) => ({
      id,
      purpose,
      url,
      endpoint,
      fields,
      expires,
    }));
}
// No model tool invokes this path. One explicit user action can consume
// exactly one operator grant, even when two replicas receive it at once.
export async function submitForm({
  user,
  p,
  q,
  tenant,
  transaction,
  workspace,
}) {
  const g = grants.find((g) => g.id === p.id);
  if (
    !formsFor(user).some((f) => f.id === p.id) ||
    p.confirm !== true ||
    !p.values ||
    Object.keys(p.values).length !== g.fields.length ||
    g.fields.some(
      (k) =>
        typeof p.values[k] !== "string" ||
        !p.values[k].trim() ||
        p.values[k].length > 500 ||
        /[\r\n]/.test(p.values[k]),
    )
  )
    throw Error("Form denied");
  const digest = hash([g, g.fields.map((k) => p.values[k])]);
  const claim = await q(
    `INSERT INTO enterprise_forms(user_id,grant_id,digest)
 SELECT id,$2,$3 FROM enterprise_users WHERE id=$1 AND active AND expires_at>now() AND policy_version=$4 AND 'computer'=ANY(agents) AND now()<$5::timestamptz ON CONFLICT DO NOTHING`,
    [user.id, g.id, digest, user.policyVersion, g.expires],
  );
  if (!claim.rowCount) return "consumed";
  try {
    if (!(await workspace())) throw Error("Expired");
    const result = await requestBrowser({
      url: g.url,
      sitzung: hash([tenant, user.id, user.policyVersion, "form", g.id]),
      form: { endpoint: g.endpoint, values: p.values, success: g.success },
    });
    if (!result.ok || !result.receipt?.confirmed || !result.bild)
      throw Error("Missing confirmation");
    await transaction(async (c) => {
      const live = await c.query(
        "SELECT FROM enterprise_users WHERE id=$1 AND active AND expires_at>now() AND policy_version=$2 FOR SHARE",
        [user.id, user.policyVersion],
      );
      if (!live.rowCount) throw Error("Revoked");
      const {
        rows: [artifact],
      } = await c.query(
        "INSERT INTO enterprise_artifacts VALUES(gen_random_uuid(),$1,null,$2,'image/jpeg',$3) RETURNING id",
        [user.id, user.policyVersion, result.bild],
      );
      await c.query(
        "UPDATE enterprise_forms SET status='confirmed',http_status=$3,artifact=$4 WHERE user_id=$1 AND grant_id=$2",
        [user.id, g.id, result.receipt.status, artifact.id],
      );
    });
    return "confirmed";
  } catch {
    return "uncertain";
  }
}
