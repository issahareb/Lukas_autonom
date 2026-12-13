// Take one row lock per affected identity, in stable order. No global
// purge on a new document, another person's revocation or a new import.
export async function invalidate(c, ids) {
  if (!ids.length) return;
  await c.query(
    "SELECT id FROM enterprise_users WHERE id=ANY($1) ORDER BY id FOR UPDATE",
    [ids],
  );
  await c.query(
    "UPDATE enterprise_users SET policy_version=policy_version+1 WHERE id=ANY($1)",
    [ids],
  );
  await c.query(
    "DELETE FROM enterprise_run_sources WHERE run_id IN (SELECT id FROM enterprise_runs WHERE user_id=ANY($1))",
    [ids],
  );
  await c.query(
    "DELETE FROM enterprise_checkpoints WHERE job IN (SELECT id FROM enterprise_jobs WHERE user_id=ANY($1))",
    [ids],
  );
  await c.query("DELETE FROM enterprise_history WHERE user_id=ANY($1)", [ids]);
  await c.query("DELETE FROM enterprise_artifacts WHERE user_id=ANY($1)", [
    ids,
  ]);
  await c.query(
    `UPDATE enterprise_jobs SET result=null,callback=null,state=CASE
  WHEN state IN ('queued','running','paused','waiting_approval','retry_at') THEN 'canceled' ELSE state END WHERE user_id=ANY($1)`,
    [ids],
  );
}
export async function readers(c, doc) {
  if (!doc) return [];
  return (
    await c.query(
      "SELECT id FROM enterprise_users WHERE role=ANY($1) OR id=ANY($2)",
      [doc.roles, doc.user_ids],
    )
  ).rows.map((r) => r.id);
}
export function validPath(path) {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    path.length <= 240 &&
    !/[\\:\x00-\x1f\x7f]/.test(path) &&
    path.split("/").every((x) => x.trim() === x && x && !x.startsWith("."))
  );
}
export async function editFile(c, user, p) {
  const {
    rows: [live],
  } = await c.query(
    "SELECT agents FROM enterprise_users WHERE id=$1 AND active AND expires_at>now() FOR UPDATE",
    [user.id],
  );
  if (!live) throw Error("Inactive");
  const {
    rows: [old],
  } = p.id
    ? await c.query(
        "SELECT * FROM enterprise_files WHERE id=$1 AND user_id=$2 FOR UPDATE",
        [p.id, user.id],
      )
    : { rows: [] };
  if (p.id && (!old || old.revision !== p.revision))
    throw Error("File conflict");
  if (old?.agents.length) await invalidate(c, [user.id]);
  if (p.remove && old) {
    await c.query("DELETE FROM enterprise_files WHERE id=$1 AND user_id=$2", [
      old.id,
      user.id,
    ]);
    return { id: old.id, removed: true };
  }
  if (
    p.remove ||
    !validPath(p.path) ||
    typeof p.content !== "string" ||
    !Array.isArray(p.agents) ||
    !p.agents.every((a) => live.agents.includes(a))
  )
    throw Error("File rejected");
  const {
    rows: [quota],
  } = await c.query(
    "SELECT count(*) AS n,coalesce(sum(octet_length(content)),0) AS bytes FROM enterprise_files WHERE user_id=$1 AND id IS DISTINCT FROM $2",
    [user.id, old?.id],
  );
  if (
    Number(quota.n) >= 200 ||
    Number(quota.bytes) + Buffer.byteLength(p.content) > 10 * 1024 * 1024
  )
    throw Error("Storage limit");
  const values = [user.id, p.path, p.content, [...new Set(p.agents)]];
  const result = old
    ? await c.query(
        "UPDATE enterprise_files SET path=$2,content=$3,agents=$4,revision=revision+1,updated_at=now() WHERE user_id=$1 AND id=$5 RETURNING id,revision",
        [...values, old.id],
      )
    : await c.query(
        "INSERT INTO enterprise_files(id,user_id,path,content,agents) VALUES(gen_random_uuid(),$1,$2,$3,$4) RETURNING id,revision",
        values,
      );
  return result.rows[0];
}
