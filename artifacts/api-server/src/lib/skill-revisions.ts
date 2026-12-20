// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import {
  cleanKnowledge,
  privateKnowledgeAllowed,
} from "@workspace/lukas-core/agent/knowledge-privacy";
import {
  evaluateTrial,
  revisionDigest,
  trialProgram,
} from "@workspace/lukas-core/agent/skill-trial";
import {
  naechsterStatus as nextStatus,
  schwach as weak,
  type Bilanz as Summary,
  type Lauf as Run,
} from "./skill-learning-core";
import type { Skill, SkillStatus } from "./skills";
import type { PoolClient as Client } from "pg";

export class SkillConflict extends Error {
  constructor() {
    super("Skill changed, trial incomplete or restoration unavailable.");
  }
}

async function transaction<T>(work: (c: Client) => Promise<T>): Promise<T> {
  if (!privateKnowledgeAllowed()) throw new SkillConflict();
  const c = await pool.connect();
  let discard = false;
  try {
    await c.query("BEGIN");
    const result = await work(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {
      discard = true;
    });
    throw e;
  } finally {
    c.release(discard);
  }
}

const acquire = (c: Client, name: string) =>
  c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 91))", [name]);

type Draft = {
  name: string;
  beschreibung: string;
  anleitung: string;
  herkunft: string;
  quelle: Record<string, unknown>;
  warnungen: string[];
};

export async function insertRevision(draft: Draft) {
  return transaction((c) => insertRevisionIn(c, draft));
}

// A knowledge import owns its transaction. Never publish outside that boundary.
export async function insertRevisionIn(c: Client, draft: Draft) {
  if (!privateKnowledgeAllowed()) throw new SkillConflict();
  if (
    [draft.name, draft.beschreibung, draft.anleitung].some(
      (v) => cleanKnowledge(v) !== v,
    )
  )
    throw new RangeError("Remove credentials before saving this procedure.");
  await acquire(c, draft.name);
  const {
    rows: [row],
  } = await c.query<{ id: number; version: number }>(
    `
      INSERT INTO lukas_skills (name,beschreibung,anleitung,herkunft,quelle,warnungen,version)
      SELECT $1,$2,$3,$4,$5::jsonb,$6::jsonb,COALESCE(MAX(version),0)+1 FROM lukas_skills WHERE name=$1
      RETURNING id,version`,
    [
      draft.name,
      draft.beschreibung,
      draft.anleitung,
      draft.herkunft,
      JSON.stringify(draft.quelle),
      JSON.stringify(draft.warnungen),
    ],
  );
  return row;
}

// Take locks in one order across maintenance, approval, rollback and import.
async function family(c: Client, id: number) {
  const name = (
    await c.query<{ name: string }>(
      "SELECT name FROM lukas_skills WHERE id=$1",
      [id],
    )
  ).rows[0]?.name;
  if (!name) return;
  await acquire(c, name);
  const { rows } = await c.query<Skill>(
    "SELECT * FROM lukas_skills WHERE name=$1 ORDER BY id FOR UPDATE",
    [name],
  );
  const current = rows.find((item) => item.id === id);
  if (!current) return;
  const live = rows.filter((item) => item.status === "aktiv");
  return { current, rows, live };
}

type Family = NonNullable<Awaited<ReturnType<typeof family>>>;
async function activate(
  c: Client,
  f: Family,
  mode: "operator" | "rated" | "shadow-v1",
  evidence: number[] = [],
) {
  const { current: s, live } = f;
  if (live.length > 1) throw new SkillConflict();
  const previous = live[0];
  if (previous?.id === s.id) return;
  if (
    mode === "shadow-v1" &&
    ((s.quelle?.trialPreviousId ?? null) !== (previous?.id ?? null) ||
      s.quelle?.trialPreviousHash !==
        (previous ? revisionDigest(previous) : null))
  )
    throw new SkillConflict();
  if (previous)
    await c.query(
      "UPDATE lukas_skills SET status='archiviert',updated_at=now() WHERE id=$1",
      [previous.id],
    );
  const release = {
    evaluation: mode,
    digest: revisionDigest(s),
    previousId: previous?.id ?? null,
    previousDigest: previous ? revisionDigest(previous) : null,
    positive: evidence.slice(0, 10),
  };
  await c.query(
    `UPDATE lukas_skills SET status='aktiv',updated_at=now(),
    quelle=quelle||jsonb_build_object('release',$2::jsonb) WHERE id=$1`,
    [s.id, JSON.stringify(release)],
  );
}

export async function changeRevision(
  id: number,
  status: SkillStatus,
  restorePrevious = false,
): Promise<boolean> {
  return transaction(async (c) => {
    const f = await family(c, id);
    if (!f) return false;
    const { current: s, live, rows } = f;
    if (restorePrevious) {
      const release = s.quelle?.release as Record<string, unknown> | undefined;
      const previous = rows.find((item) => item.id === release?.previousId);
      if (
        status !== "archiviert" ||
        live.length !== 1 ||
        live[0].id !== s.id ||
        release?.digest !== revisionDigest(s) ||
        !previous ||
        previous.status !== "archiviert" ||
        release.previousDigest !== revisionDigest(previous)
      )
        throw new SkillConflict();
      await c.query(
        "UPDATE lukas_skills SET status='archiviert',updated_at=now() WHERE id=$1",
        [id],
      );
      await c.query(
        "UPDATE lukas_skills SET status='aktiv',updated_at=now() WHERE id=$1",
        [previous.id],
      );
      return true;
    }
    if (status === "aktiv") {
      if (s.herkunft === "destilliert" && s.status !== "aktiv")
        throw new SkillConflict();
      await activate(c, f, "operator");
      return true;
    }
    if (status === "probe") {
      if (
        s.herkunft === "destilliert" &&
        (!trialProgram(s) || s.status === "aktiv" || live.length > 1)
      )
        throw new SkillConflict();
      const last = (
        await c.query<{ id: number }>(
          "SELECT COALESCE(max(id),0) AS id FROM lukas_messages",
        )
      ).rows[0].id;
      const trial = {
        trialId: randomUUID(),
        trialAfter: last,
        trialDigest: revisionDigest(s),
        trialPreviousId: live[0]?.id ?? null,
        trialPreviousHash: live[0] ? revisionDigest(live[0]) : null,
      };
      await c.query(
        `UPDATE lukas_skills SET status='probe',updated_at=now(),erfolge=0,fehlschlaege=0,
        quelle=quelle||$2::jsonb WHERE id=$1`,
        [id, JSON.stringify(trial)],
      );
      return true;
    }
    await c.query(
      "UPDATE lukas_skills SET status=$2,updated_at=now() WHERE id=$1",
      [id, status],
    );
    return true;
  });
}

export async function reviewRevision(
  snapshot: Skill,
  summary: Summary,
  runs: readonly Run[],
) {
  return transaction(async (c) => {
    const f = await family(c, snapshot.id);
    if (!f) return;
    const s = f.current;
    if (
      s.status !== snapshot.status ||
      revisionDigest(s) !== revisionDigest(snapshot) ||
      s.quelle?.trialId !== snapshot.quelle?.trialId
    )
      return;
    const shadow = s.herkunft === "destilliert" && s.status === "probe";
    const trial = shadow ? evaluateTrial(s, runs) : undefined;
    if (shadow && !trial) return;
    // Concurrent maintenance can read the newly promoted row before its
    // first use. Preserve trial evidence until there is live feedback.
    if (
      s.status === "aktiv" &&
      summary.erfolge + summary.fehlschlaege === 0 &&
      (s.quelle?.release as { evaluation?: string } | undefined)?.evaluation ===
        "shadow-v1"
    )
      return;
    const x = trial ?? summary;
    const next = nextStatus(s.status, x);
    const labelled = s.status === "aktiv" && weak(x);
    const warnings = labelled
      ? [...new Set([...(s.warnungen ?? []), "schwache Erfolgsquote"])]
      : (s.warnungen ?? []);
    await c.query(
      `UPDATE lukas_skills SET erfolge=$2,fehlschlaege=$3,updated_at=now(),warnungen=$4::jsonb WHERE id=$1`,
      [s.id, x.erfolge, x.fehlschlaege, JSON.stringify(warnings)],
    );
    if (next === "aktiv") {
      if (shadow && x.fehlschlaege > 0) return;
      await activate(c, f, shadow ? "shadow-v1" : "rated", trial?.positive);
    }
    if (next === "entwurf")
      await c.query(
        "UPDATE lukas_skills SET status='entwurf',updated_at=now() WHERE id=$1",
        [s.id],
      );
    return { next, labelled };
  });
}
