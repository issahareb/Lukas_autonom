// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Pool } from "pg";
import { install } from "./market";
import { inTransaction } from "../db";
import { propose,commitDraft } from "../learned";
import type { Teacher } from "../learning";

// A bounded, resumable pass. No request is sent to a provider unless both switches
// are enabled, a private skill was actually used and its existing consent is current.
export async function maintainWorkspace(pool:Pool, teacher?:Teacher) {
  await pool.query("DELETE FROM desk_links WHERE expires<=now()");
  await pool.query("DELETE FROM desk_archive WHERE archived<now()-interval '30 days'");
  await pool.query("DELETE FROM desk_trials WHERE entered<now()-interval '180 days'");
  await pool.query("DELETE FROM desk_photos p USING desk_editions e WHERE e.id=p.edition AND e.state='rejected' AND e.submitted<now()-interval '30 days'");
  const candidates=await pool.query(`WITH next AS (
    SELECT person FROM desk_options d JOIN accounts a ON a.id=d.person
    WHERE a.stopped_at IS NULL AND (upkeep OR background OR EXISTS(SELECT FROM desk_installs WHERE person=d.person AND sync))
      AND (serviced IS NULL OR serviced<now()-interval '1 hour')
    ORDER BY serviced NULLS FIRST FOR UPDATE OF d SKIP LOCKED LIMIT 25)
    UPDATE desk_options d SET serviced=now() FROM next WHERE d.person=next.person RETURNING d.*`);
  for(const candidate of candidates.rows) {
    const a=candidate.person;
    await inTransaction(pool,async db=>{
      const prefs=(await db.query(`SELECT d.* FROM desk_options d JOIN accounts a ON d.person=a.id
        WHERE d.person=$1 AND a.stopped_at IS NULL FOR UPDATE OF a,d`,[a])).rows[0];
      if(!prefs)return;
      if(prefs.upkeep){
        await db.query(`WITH ranked AS (
            SELECT id, row_number() OVER (PARTITION BY text COLLATE "C" ORDER BY id DESC) AS position
            FROM facts WHERE account_id=$1
          ), moved AS (
            DELETE FROM facts WHERE account_id=$1 AND id IN (
              SELECT id FROM ranked WHERE position>1 ORDER BY id LIMIT 25
            ) RETURNING text
          ) INSERT INTO desk_archive(id,person,text) SELECT gen_random_uuid(),$1,text FROM moved`, [a]);
      }
      const updates=await db.query(`SELECT active FROM desk_installs i JOIN desk_offers o ON o.id=i.offer
        WHERE person=$1 AND i.sync AND o.active<>i.edition LIMIT 20`,[a]);
      for(const row of updates.rows)await install(db,a,row.active,true);
    });
    if(!teacher || !candidate.background || process.env.LUKAS_DESK_LEARNING!=="on")continue;
    const job=(await pool.query(`INSERT INTO desk_attempts(message)
      SELECT u.message FROM skill_uses u JOIN learned_skills s ON u.skill=s.id AND u.revision=s.revision
      JOIN messages m ON m.id=u.message JOIN conversations c ON m.conversation_id=c.id AND c.account_id=s.account_id
      JOIN desk_options d ON s.account_id=d.person JOIN accounts a ON a.id=d.person
      WHERE s.account_id=$1 AND s.evolve AND d.background AND NOT s.imported AND s.scope='private'
        AND a.stopped_at IS NULL AND m.rating IS DISTINCT FROM false
        AND m.created_at>now()-interval '1 day' AND m.created_at<now()-interval '10 minutes'
        AND NOT EXISTS(SELECT FROM messages n WHERE n.conversation_id=c.id AND n.id>m.id)
        AND NOT EXISTS(SELECT FROM desk_attempts WHERE message=m.id)
      ORDER BY u.message DESC LIMIT 1 ON CONFLICT DO NOTHING RETURNING message`,[a])).rows[0];
    if(!job)continue;
    const guarded:Teacher=async(account,prompt,evidence)=>{
      if(account!==a||!(await pool.query(`SELECT FROM accounts a JOIN desk_options d ON a.id=d.person
        JOIN learned_skills s ON s.account_id=a.id JOIN skill_uses u ON u.skill=s.id AND u.revision=s.revision
        WHERE a.id=$1 AND d.background AND a.stopped_at IS NULL AND s.evolve AND s.scope='private'
          AND NOT s.imported AND u.message=$2`,[a,job.message])).rowCount)return;
      return teacher(a,prompt,evidence);
    };
    const draft=await propose(pool,a,job.message,candidate.language==="de",false,guarded);
    if(draft && draft!=="oversize" && draft.previous) await commitDraft(pool,a,job.message,draft.proof,"",true,true);
  }
}
