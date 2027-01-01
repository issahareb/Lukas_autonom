// SPDX-License-Identifier: AGPL-3.0-only
// Operator-only. Read an isolated restored copy via a local PostgreSQL socket.
// No app entry point, automatic migration, sign-in or mail. See README.md.
import { pathToFileURL } from 'node:url';
import { createHash, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';

const requireDb = createRequire(new URL('../../lib/db/package.json', import.meta.url));
const hold = reason => { throw new Hold(reason); };
class Hold extends Error {}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const email = /^[^\s@<>,;:"\\()[\]]{1,64}@[a-z0-9.-]+\.[a-z]{2,63}$/;
function address(s) {
  if (typeof s !== 'string' || s.length > 254 || !email.test(s) || s !== s.trim().toLowerCase()) hold('ADDRESS');
  return s;
}

// An allowlist, not a discovery-based export. Never query other schemas for data.
const personal = [
  'faktenpruefung', 'meldungen', 'profil', 'firmenwissen', 'telefon_gedaechtnis', 'tagesberichte', 'memories', 'claims', 'episodes', 'actions', 'strategies', 'erfahrungen',
  'known_agents', 'status', 'emotions', 'character', 'diary', 'goals', 'ziel_arbeit',
  'ziel_berichte', 'skills', 'subagents', 'gruppen', 'gruppen_nachrichten',
  'conversations', 'messages', 'source_marks', 'attachments', 'attachment_chunks',
  'arbeitsfortschritt', 'lauf_schritte', 'media_jobs', 'dauerauftraege', 'code_proposals'
];
const direct = ['project_books', 'facts', 'conversations', 'jobs', 'learned_skills', 'learning_drafts'];
const relations = {
  messages: 'cloud.messages r JOIN cloud.conversations c ON c.id=r.conversation_id WHERE c.account_id=$1',
  files: 'cloud.files r JOIN cloud.conversations c ON c.id=r.conversation_id WHERE c.account_id=$1',
  runs: 'cloud.runs r JOIN cloud.jobs j ON j.id=r.job_id WHERE j.account_id=$1',
  skill_history: 'cloud.skill_history r JOIN cloud.learned_skills k ON k.id=r.skill WHERE k.account_id=$1',
  skill_uses: 'cloud.skill_uses r JOIN cloud.learned_skills k ON k.id=r.skill JOIN cloud.messages m ON m.id=r.message JOIN cloud.conversations c ON c.id=m.conversation_id WHERE c.account_id=$1 AND k.account_id=$1',
};
const personalCheck = `
 SELECT
   EXISTS (SELECT FROM public.lukas_messages m WHERE NOT EXISTS
     (SELECT FROM public.lukas_conversations c WHERE c.id=m.conversation_id)) AS missing_chat,
   EXISTS (SELECT FROM public.lukas_gruppen_nachrichten m WHERE NOT EXISTS
     (SELECT FROM public.lukas_gruppen g WHERE g.id=m.gruppe_id)) AS missing_group,
   EXISTS (SELECT FROM public.lukas_attachment_chunks p WHERE NOT EXISTS
     (SELECT FROM public.lukas_attachments a WHERE a.id=p.attachment_id)) AS orphan_chunk,
   EXISTS (SELECT FROM public.lukas_attachments a WHERE a.size_bytes<0 OR NOT EXISTS
     (SELECT FROM public.lukas_conversations c WHERE c.id=a.conversation_id)) AS missing_file_chat,
   (SELECT count(*) FROM public.lukas_profil WHERE id=1) <> 1 AS profile_missing,
   EXISTS (SELECT FROM public.lukas_memories m WHERE m.ersetzt_durch IS NOT NULL AND NOT EXISTS
     (SELECT FROM public.lukas_memories n WHERE n.id=m.ersetzt_durch)) AS memory_link,
   EXISTS (SELECT FROM public.lukas_claims k WHERE k.episode_id IS NOT NULL AND NOT EXISTS
     (SELECT FROM public.lukas_episodes e WHERE e.id=k.episode_id)) AS episode_link,
   EXISTS (SELECT FROM public.lukas_erfahrungen r WHERE
     (r.episode_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.lukas_episodes e WHERE e.id=r.episode_id)) OR
     (r.conversation_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.lukas_conversations c WHERE c.id=r.conversation_id))) AS learning_link,
   EXISTS (SELECT FROM public.lukas_arbeitsfortschritt r WHERE r.conversation_id IS NOT NULL AND NOT EXISTS
     (SELECT FROM public.lukas_conversations c WHERE c.id=r.conversation_id)) AS progress_link,
   EXISTS (SELECT FROM public.lukas_ziel_arbeit z WHERE NOT EXISTS
     (SELECT FROM public.lukas_goals g WHERE g.id=z.goal_id)) AS goal_link,
   EXISTS (SELECT FROM public.lukas_attachments a WHERE a.message_id IS NOT NULL AND NOT EXISTS
     (SELECT FROM public.lukas_messages m WHERE m.id=a.message_id AND m.conversation_id=a.conversation_id)) AS message_link,
   EXISTS (SELECT FROM public.lukas_attachments a LEFT JOIN (
     SELECT attachment_id, min(part) AS first_part, max(part) AS last_part, count(*) AS parts,
       bool_or(chunk_sha256 IS NULL OR chunk_sha256 <> encode(sha256(decode(data,'base64')),'hex')) AS invalid,
       sum(octet_length(decode(data,'base64'))) AS bytes
     FROM public.lukas_attachment_chunks GROUP BY attachment_id
   ) p ON p.attachment_id=a.id WHERE
     CASE WHEN a.data='@video-chunks:1' THEN
       p.parts IS NULL OR p.first_part<>0 OR p.last_part::bigint+1<>p.parts OR p.invalid OR p.bytes<>a.size_bytes OR a.video_sha256 IS NULL
     ELSE p.parts IS NOT NULL OR octet_length(decode(a.data,'base64'))<>a.size_bytes OR
       (a.video_sha256 IS NOT NULL AND a.video_sha256<>encode(sha256(decode(a.data,'base64')),'hex')) END) AS file_parts`;

const cloudCheck = `
 WITH chats AS (SELECT id FROM cloud.conversations WHERE account_id=$1),
      msgs AS (SELECT m.id,m.conversation_id FROM cloud.messages m JOIN chats c ON c.id=m.conversation_id),
      skills AS (SELECT id,source FROM cloud.learned_skills WHERE account_id=$1)
 SELECT
   EXISTS (SELECT FROM skills s WHERE s.source IS NOT NULL AND NOT EXISTS
     (SELECT FROM msgs WHERE id=s.source)) AS skill_source,
   EXISTS (SELECT FROM cloud.skill_uses u WHERE
     EXISTS (SELECT FROM msgs m WHERE m.id=u.message) <> EXISTS (SELECT FROM skills s WHERE s.id=u.skill)) AS skill_use,
   EXISTS (SELECT FROM cloud.learning_drafts d WHERE
     (d.account_id=$1) <> EXISTS (SELECT FROM msgs m WHERE m.id=d.message)) AS draft_link,
   EXISTS (SELECT FROM cloud.jobs j WHERE j.account_id=$1 AND j.conversation_id IS NOT NULL AND NOT EXISTS
     (SELECT FROM chats c WHERE c.id=j.conversation_id)) AS job_link,
   EXISTS (SELECT FROM cloud.files f JOIN chats c ON c.id=f.conversation_id WHERE
     octet_length(f.data)<>f.size_bytes OR (f.message_id IS NOT NULL AND NOT EXISTS
       (SELECT FROM msgs m WHERE m.id=f.message_id AND m.conversation_id=f.conversation_id))) AS file_link,
   EXISTS (SELECT FROM cloud.computer_work WHERE account_id=$1 AND expires_at>now()) AS workspace_busy,
   EXISTS (SELECT FROM cloud.computers WHERE account_id=$1 AND (machine IS NOT NULL OR closing_until IS NOT NULL)) AS workspace_live`;

// Bind to a UUID obtained independently from an authenticated session.
// A contact address or an approximate account count is never proof.
// This path deliberately does NOT add an email alias to an old Cloud UUID.
// An independently registered target can be paired to Personal on its own.
async function destination(db, input) {
  if (typeof input.account !== 'string' || typeof input.source !== 'string' || !uuid.test(input.account) || !uuid.test(input.source) || input.source === input.account) hold('LINK_IDS');
  const next = address(input.next);
  const { rows: [r] } = await db.query(`
    SELECT
      EXISTS (SELECT FROM cloud.accounts a JOIN cloud.identities i ON i.account_id=a.id
        WHERE a.id=$1 AND a.guest_left IS NULL AND a.stopped_at IS NULL
          AND i.provider='email' AND i.subject=$2) AS verified,
      EXISTS (SELECT FROM cloud.accounts WHERE lower(btrim(email))=$2 AND id<>$1) AS collision,
      EXISTS (SELECT FROM cloud.identities WHERE provider='email' AND lower(btrim(subject))=$2
        AND (account_id<>$1 OR subject<>$2)) AS identity_collision,
      EXISTS (SELECT FROM cloud.identities WHERE account_id=$1
        AND NOT (provider='email' AND subject=$2)) AS other_methods
  `, [input.account, next]);
  if (!r.verified || r.collision || r.identity_collision) hold('UNVERIFIED_OR_AMBIGUOUS_DESTINATION');
  if (r.other_methods) hold('VERIFY_ALL_SIGN_IN_METHODS');
  return { destinationVerified: true };
}

async function classify(db, input) {
  const id = input.account;
  if (typeof id !== 'string' || !uuid.test(id)) hold('EXPECTED_ACCOUNT_REQUIRED');
  const old = address(input.old), next = address(input.next);
  if (old === next) hold('SAME_ADDRESS');
  const { rows: [r] } = await db.query(`
    SELECT
      EXISTS (SELECT FROM cloud.accounts WHERE id=$1 AND guest_left IS NULL) AS registered,
      EXISTS (SELECT FROM cloud.identities WHERE provider='email' AND subject=$2 AND account_id=$1) AS previous,
      EXISTS (SELECT FROM cloud.identities WHERE provider='email' AND subject=$3 AND account_id=$1) AS linked,
      EXISTS (SELECT FROM cloud.identities WHERE provider='email' AND lower(btrim(subject)) IN ($2,$3)
        AND (account_id<>$1 OR subject<>lower(btrim(subject)))) AS collision,
      EXISTS (SELECT FROM cloud.accounts WHERE lower(btrim(email)) IN ($2,$3) AND id<>$1) AS contact_collision,
      EXISTS (SELECT FROM cloud.accounts WHERE id=$1 AND email NOT IN ('',$2,$3)) AS contact_review,
      EXISTS (SELECT FROM cloud.accounts WHERE id=$1 AND email=$3) AS next_contact,
      EXISTS (SELECT FROM cloud.identities WHERE account_id=$1 AND
        (provider<>'email' OR subject NOT IN ($2,$3))) AS other_methods,
      EXISTS (SELECT FROM cloud.tickets WHERE email IN ($2,$3) AND expires_at>now()) AS pending_ticket
    `, [id, old, next]);
  if (r.collision || r.contact_collision) hold('IDENTITY_CONFLICT');
  if (!r.registered) hold('NO_REGISTERED_ACCOUNT');
  if (input.phase === 'retired') {
    if (r.previous || !r.linked || !r.next_contact || !input.baseline) hold('RETIREMENT_REVIEW');
  } else if (!r.previous) hold('NO_PROVEN_SOURCE_ON_EXPECTED_ACCOUNT');
  if (input.phase === 'linked' && !r.linked) hold('LINK_MISSING');
  if (r.contact_review || (r.next_contact && !r.linked)) hold('CONTACT_REVIEW');
  if (r.pending_ticket) hold('PENDING_TICKET');
  return { previous: r.previous, nextContact: r.next_contact, link: r.linked ? 'ALREADY_BOUND' : 'NOT_BOUND', reviewOtherMethods: r.other_methods };
}

// Fingerprint inside the restored data boundary. No record, raw digest, UUID or
// e-mail goes into the report. Sort hashes for deterministic duplicate handling.
async function manifest(db, key, label, from, args, projection = 'to_jsonb(r)') {
  const mac = createHmac('sha256', key).update(label + '\0');
  let count = 0;
  await db.query(`DECLARE inventory_rows NO SCROLL CURSOR FOR
    SELECT sha256(convert_to((${projection})::text,'UTF8')) AS fingerprint FROM ${from} ORDER BY 1`, args);
  for (;;) {
    const { rows } = await db.query('FETCH FORWARD 256 FROM inventory_rows');
    for (const row of rows) {
      if (!Buffer.isBuffer(row.fingerprint) || row.fingerprint.length !== 32) hold('FINGERPRINT');
      mac.update(row.fingerprint);
      count++;
    }
    if (rows.length < 256) break;
  }
  await db.query('CLOSE inventory_rows');
  return { count, mac: mac.digest('hex') };
}

// Stream one chunk at a time in the isolated process. Do not retain video bytes.
async function verifyVideos(db) {
  await db.query(`DECLARE parts NO SCROLL CURSOR FOR
    SELECT a.id, a.video_sha256, decode(p.data,'base64') AS bytes
    FROM public.lukas_attachments a JOIN public.lukas_attachment_chunks p ON p.attachment_id=a.id
    WHERE a.data='@video-chunks:1' ORDER BY a.id,p.part`);
  let id, hash, expected;
  function finish() {
    if (hash && hash.digest('hex') !== expected) hold('VIDEO_DIGEST');
  }
  for (;;) {
    const { rows: [part] } = await db.query('FETCH NEXT FROM parts');
    if (!part) break;
    if (part.id !== id) {
      finish();
      id = part.id;
      hash = createHash('sha256');
      expected = part.video_sha256;
    }
    hash.update(part.bytes);
  }
  finish();
  await db.query('CLOSE parts');
}

async function inventory(db, input) {
  const cloud = input.scope === 'cloud';
  if (!cloud && input.scope !== 'personal') hold('SCOPE');
  if (typeof input.key !== 'string' || !/^[0-9a-f]{64}$/.test(input.key)) hold('LOCAL_KEY_REQUIRED');
  const key = Buffer.from(input.key, 'hex');
  const args = cloud ? [input.account] : [];
  const pairing = input.purpose === 'personal-link';
  if (input.purpose !== undefined && !pairing) hold('PURPOSE');
  if (pairing && (typeof input.account !== 'string' || typeof input.source !== 'string' || !uuid.test(input.source) || !uuid.test(input.account) || input.source === input.account ||
      input.old !== undefined || input.phase === 'retired')) hold('PAIRING_SCOPE');
  const identity = cloud ? (pairing ? await destination(db, input) : await classify(db, input)) : undefined;
  // Bind even a not-yet-linked destination to the original request.
  const binding = createHmac('sha256', key)
    .update(JSON.stringify(pairing ? [input.scope, input.purpose, input.source, input.account, address(input.next)]
      : cloud ? [input.scope, input.account, input.old, input.next] : [input.scope]))
    .digest('hex');
  const { rows: [checks] } = await db.query(cloud ? cloudCheck : personalCheck, args);
  const review = Object.keys(checks).filter(k => checks[k] !== false);
  if (review.length) hold('REVIEW_' + review.join('_'));
  const tables = {};
  const record = async (label, from, projection) => {
    tables[label] = await manifest(db, key, input.scope + '/' + label, from, args, projection);
  };
  if (cloud) {
    // Primary contact will change. Identity, sessions and volatile billing/usage
    // are not knowledge. Do not mask changes to profile, consents or account ID.
    await record('profile', 'cloud.accounts r WHERE r.id=$1',
      "to_jsonb(r) - ARRAY['email','session_start','week_start']::text[]");
    for (const name of direct) await record(name, `cloud.${name} r WHERE r.account_id=$1`);
    for (const [name, from] of Object.entries(relations)) await record(name, from, name==='files'
      ? "jsonb_build_array(r.id,r.conversation_id,r.message_id,r.filename,r.mime_type,r.size_bytes,sha256(r.data),r.created_at,r.pdf_layout)"
      : undefined);
    await record('workspace', 'cloud.computers r WHERE r.account_id=$1',
      'jsonb_build_array(r.account_id,r.name,r.saved)');
    for (const name of ['devices', 'own_keys', 'purchases', 'invites', 'quotas', 'news_consents', 'ide_runs']) {
      const { rows: [row] } = await db.query(`SELECT count(*)::text AS count FROM cloud.${name} WHERE account_id=$1`, args);
      tables[name] = { count: Number(row.count) };
    }
  } else {
    await verifyVideos(db);
    for (const name of personal) await record(name, `public.lukas_${name} r`);
    if (pairing) {
      // A new table must never disappear silently from a source/restore comparison.
      // No automatic SELECT on an unknown relation, even on the isolated copy.
      const { rows } = await db.query(`SELECT relname FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname='public' AND t.relkind IN ('r','p','f','m') ORDER BY relname`);
      const unclassified = rows.map(r => r.relname).filter(name => !personal.some(table => name === 'lukas_' + table));
      const approved = input.archiveOnly ?? [];
      if (!Array.isArray(approved) || !isDeepStrictEqual(approved, unclassified)) hold('REVIEW_ARCHIVE_ONLY_TABLES');
      tables.archiveOnly = { count: unclassified.length, mac: createHmac('sha256',key).update(JSON.stringify(unclassified)).digest('hex') };
    }
  }
  const before = input.baseline;
  if (before) {
    if (before.version !== 1 || before.binding !== binding || before.scope !== input.scope || before.phase !== 'before' ||
        before.status !== 'INVENTORY_ONLY' || (cloud && (pairing ? before.identity?.destinationVerified !== true : before.identity?.previous !== true))) hold('WRONG_BASELINE');
    if (!isDeepStrictEqual(before.tables, tables)) hold('DATA_DRIFT');
    if (cloud && input.phase === 'rollback' && !isDeepStrictEqual(before.identity, identity)) hold('IDENTITY_DRIFT');
  }
  return { version: 1, binding, scope: input.scope, phase: input.phase,
    status: before ? 'UNCHANGED_MANIFEST_ONLY' : 'INVENTORY_ONLY', identity, tables };
}

async function main() {
  if (process.argv.length !== 2 || process.stdin.isTTY) hold('PRIVATE_STDIN_REQUIRED');
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (!input || typeof input.socket !== 'string' || typeof input.database !== 'string' ||
      typeof input.user !== 'string' || input.restore !== 'isolated-copy' || !/^\/[a-zA-Z0-9_/-]+$/.test(input.socket) ||
      !/^review_[a-z0-9_]+$/.test(input.database) || !/^review_[a-z0-9_]+$/.test(input.user)) hold('RESTORE_REQUIRED');
  if (!['before', 'linked', 'retired', 'rollback'].includes(input.phase) ||
      (input.phase === 'before' ? input.baseline !== undefined : !input.baseline)) hold('BASELINE_REQUIRED');
  const { Client } = requireDb('pg');
  const db = new Client({ host: input.socket, port: 5432, database: input.database, user: input.user,
    application_name: 'offline-continuity', connectionTimeoutMillis: 5000,
    options: '-c default_transaction_read_only=on -c search_path=pg_catalog -c statement_timeout=60000 -c lock_timeout=2000' });
  db.on('error', () => {
    process.stderr.write('HOLD DISCONNECTED\n');
    process.exit(2);
  });
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    await db.query("SET LOCAL bytea_output='hex'");
    await db.query("SET LOCAL row_security=off");
    const { rows: [guard] } = await db.query(`SELECT current_database()=$1 AND current_user=$2
      AND inet_server_addr() IS NULL AND current_setting('transaction_read_only')='on'
      AND NOT rolsuper AND NOT rolbypassrls AS ok FROM pg_catalog.pg_roles WHERE rolname=current_user`, [input.database,input.user]);
    if (!guard?.ok) hold('UNSAFE_CONTEXT');
    const result = await inventory(db, input);
    await db.query('ROLLBACK');
    process.stdout.write(JSON.stringify(result) + '\n');
  } finally { await db.end(); }
}
export { personal, inventory, manifest, destination };
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main().catch(error => {
  process.stderr.write('HOLD ' + (error instanceof Hold ? error.message : 'INVENTORY_UNAVAILABLE') + '\n');
  process.exitCode = 2;
});
