-- SPDX-License-Identifier: AGPL-3.0-only
-- ID spaces are unrelated, even when the integers happen to match.
DO $move$
DECLARE
  owner_id_ uuid := (SELECT owner_id FROM pg_temp.recipient);
  r record;
  d jsonb;
  v_room integer;
  v_message integer;
  v_book integer;
  v_skill uuid;
  v_title text;
  suffix integer;
  v_fact bigint;
  body text;
BEGIN
  FOR r IN SELECT * FROM pg_temp.incoming WHERE kind IN ('conversations','gruppen','volume')
            ORDER BY kind,old_id::bigint LOOP
    d := r.doc;
    INSERT INTO cloud.conversations(account_id,title,created_at)
      VALUES(owner_id_,coalesce(d->>'title',d->>'name'),coalesce((d->>'created_at')::timestamptz,now()))
      RETURNING id INTO v_room;
    UPDATE pg_temp.incoming SET room=v_room WHERE ordinal=r.ordinal;
  END LOOP;
  FOR r IN SELECT * FROM pg_temp.incoming WHERE kind IN ('messages','gruppen_nachrichten')
            ORDER BY kind,old_id::bigint LOOP
    d := r.doc;
    SELECT room INTO STRICT v_room FROM pg_temp.incoming WHERE
      (kind='conversations' AND r.kind='messages' AND old_id=d->>'conversation_id') OR
      (kind='gruppen' AND r.kind='gruppen_nachrichten' AND old_id=d->>'gruppe_id');
    INSERT INTO cloud.messages(conversation_id,role,content,steps,modell,created_at,interactive)
    VALUES(v_room,CASE WHEN coalesce(d->>'role',d->>'von')='user' THEN 'user' ELSE 'assistant' END,
      CASE WHEN r.kind='gruppen_nachrichten' THEN concat_ws(' · ',nullif(d->>'name',''),d->>'text')
           WHEN d->>'role' IN ('assistant','user') THEN d->>'content'
           ELSE concat_ws(' · ',d->>'role',d->>'content') END,
      coalesce(nullif(d->'steps','null'::jsonb),'[]'::jsonb),nullif(d->'modell','null'::jsonb),
      (d->>'created_at')::timestamptz,false) RETURNING id INTO v_message;
    UPDATE pg_temp.incoming SET room=v_room,msg=v_message WHERE ordinal=r.ordinal;
  END LOOP;
  UPDATE cloud.conversations c SET seen_message_id=coalesce((
    SELECT max(m.msg) FROM pg_temp.incoming m WHERE m.room=c.id AND m.kind='messages'
      AND m.old_id::int <= (p.doc->>'seen_message_id')::int),0)
    FROM pg_temp.incoming p WHERE p.kind='conversations' AND p.room=c.id AND c.account_id=owner_id_
      AND p.doc->>'seen_message_id' IS NOT NULL;

  -- Keep the conversation association for former work and experience rows.
  UPDATE pg_temp.incoming i SET room=c.room FROM pg_temp.incoming c
    WHERE c.kind='conversations' AND i.kind IN ('erfahrungen','arbeitsfortschritt')
      AND c.old_id=i.doc->>'conversation_id';
  -- A collision with an existing Cloud skill never overwrites that workflow.
  -- Group versions by the Personal skill name. All original rows remain in the ledger.
  FOR r IN SELECT DISTINCT ON (doc->>'name') * FROM pg_temp.incoming WHERE kind='skills'
       ORDER BY doc->>'name',(doc->>'status'='aktiv') DESC,(doc->>'version')::int DESC,old_id::int DESC LOOP
    d := r.doc;
    v_title := coalesce(nullif(btrim(d->>'name'),''),'Personal');
    suffix := 0;
    WHILE EXISTS (SELECT FROM cloud.learned_skills WHERE account_id=owner_id_ AND lower(title)=lower(v_title)) LOOP
      suffix := suffix+1;
      v_title := (d->>'name') || ' (Personal ' || suffix || ')';
    END LOOP;
    INSERT INTO cloud.learned_skills(id,account_id,title,keywords,items,shared_title,shared_items,
        imported,automatic,approved,evolve,revision,note,saved_at)
      VALUES(gen_random_uuid(),owner_id_,v_title,'{}',ARRAY[d->>'anleitung'],'','{}',
        true,false,false,false,(SELECT count(*) FROM pg_temp.incoming WHERE kind='skills' AND doc->>'name'=d->>'name'),
        left(concat_ws(' · ',d->>'status',d->>'beschreibung'),600),(d->>'updated_at')::timestamptz)
      RETURNING id INTO v_skill;
    UPDATE pg_temp.incoming SET skill=v_skill WHERE kind='skills' AND doc->>'name'=d->>'name';
    INSERT INTO cloud.skill_history(skill,revision,snapshot,saved_at)
      SELECT v_skill,row_number() OVER (ORDER BY (doc->>'version')::int,old_id::int),
        jsonb_build_object('items',jsonb_build_array(doc->>'anleitung'),'trace','[]'::jsonb,'keywords','[]'::jsonb,
          'note',left(doc->>'beschreibung',600),'shared_title','','shared_items','[]'::jsonb),
        (doc->>'updated_at')::timestamptz FROM pg_temp.incoming WHERE skill=v_skill AND ordinal<>r.ordinal;
  END LOOP;
  FOR r IN SELECT * FROM pg_temp.incoming WHERE kind='goals' ORDER BY old_id::int LOOP
    d := r.doc;
    INSERT INTO cloud.project_books(account_id,title,instructions,sources)
      VALUES(owner_id_,d->>'title',concat_ws(E'\n',d->>'description',d->>'erledigt_wenn'),
        concat_ws(E'\n',d->>'status',d->>'progress',d->>'nachweis')) RETURNING id INTO v_book;
    UPDATE pg_temp.incoming SET book=v_book WHERE ordinal=r.ordinal;
  END LOOP;
  -- Status and provenance stay available even when a row is unsuitable for current recall.
  FOR r IN SELECT * FROM pg_temp.incoming WHERE kind IN
    ('memories','profil','firmenwissen','claims','strategies','erfahrungen','episodes') ORDER BY ordinal LOOP
    d := r.doc;
    body := CASE
      WHEN r.kind='memories' AND d->>'gueltig_bis' IS NULL AND d->>'ersetzt_durch' IS NULL THEN d->>'content'
      WHEN r.kind='profil' THEN concat_ws(E'\n',d->>'name',d->>'firma',d->>'branche',d->>'website',d->>'ort',d->>'ueber')
      WHEN r.kind='firmenwissen' AND d->>'bereich' NOT IN ('telefon','telephone') THEN concat_ws(E'\n',d->>'titel',d->>'inhalt')
      WHEN r.kind='claims' AND d->>'status' IN ('verified','corroborated') THEN concat_ws(' ',d->>'subject',d->>'predicate',d->>'value')
      WHEN r.kind='strategies' AND (d->>'active')::boolean THEN concat_ws(E'\n',d->>'name',d->>'rule')
      WHEN r.kind='erfahrungen' AND r.room IS NULL AND d->>'recall_mode'<>'paused' THEN concat_ws(E'\n',d->>'werkzeug',d->>'kontext',d->>'gelungen',d->>'grund')
      WHEN r.kind='episodes' THEN d->>'summary' END;
    IF length(btrim(body))>0 AND NOT EXISTS (SELECT FROM cloud.facts WHERE account_id=owner_id_
        AND md5(lower(text))=md5(lower(body)) AND lower(text)=lower(body)) THEN
      INSERT INTO cloud.facts(account_id,text,created_at)
        VALUES(owner_id_,body,coalesce((d->>'created_at')::timestamptz,(d->>'observed_at')::timestamptz,(d->>'started_at')::timestamptz,now()))
        RETURNING id INTO v_fact;
      UPDATE pg_temp.incoming SET fact=v_fact WHERE ordinal=r.ordinal;
    END IF;
  END LOOP;
END $move$;
