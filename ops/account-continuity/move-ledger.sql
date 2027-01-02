-- SPDX-License-Identifier: AGPL-3.0-only
-- Preserve source references, without making a second copy of message/file bodies.
  UPDATE pg_temp.incoming i SET room=a.room,file_id=a.file_id FROM pg_temp.incoming a
    WHERE a.kind='attachments' AND i.kind='attachment_chunks' AND a.old_id=i.doc->>'attachment_id';
INSERT INTO cloud.personal_move_items(account_id,ordinal,kind,original,detail,room,msg,file_id,skill,fact,book)
SELECT owner_id,ordinal,kind,old_id,
  CASE WHEN kind IN ('messages','gruppen_nachrichten') THEN doc-ARRAY['content','text','steps','modell']
       WHEN kind IN ('conversations','gruppen') THEN doc-ARRAY['title','name']
       ELSE doc END,room,msg,file_id,skill,fact,book
  FROM pg_temp.incoming CROSS JOIN pg_temp.recipient;
DO $audit$
BEGIN
  IF EXISTS (SELECT FROM pg_temp.incoming i JOIN cloud.conversations c ON c.id=i.room
       WHERE c.account_id<>(SELECT owner_id FROM pg_temp.recipient))
    OR EXISTS (SELECT FROM pg_temp.incoming i JOIN cloud.messages m ON m.id=i.msg
       WHERE m.conversation_id<>i.room OR (i.kind='messages' AND i.doc->>'role' IN ('user','assistant')
         AND (m.content IS DISTINCT FROM i.doc->>'content' OR m.role IS DISTINCT FROM i.doc->>'role'
           OR m.created_at IS DISTINCT FROM (i.doc->>'created_at')::timestamptz)))
    OR EXISTS (SELECT FROM pg_temp.incoming i JOIN cloud.learned_skills s ON s.id=i.skill
       WHERE s.account_id<>(SELECT owner_id FROM pg_temp.recipient)
          OR s.automatic OR s.approved OR s.evolve OR s.scope<>'private' OR NOT s.imported)
    OR EXISTS (SELECT FROM pg_temp.incoming i WHERE i.kind='skills' GROUP BY i.skill
       HAVING count(*)<>1+(SELECT count(*) FROM cloud.skill_history h WHERE h.skill=i.skill))
    OR EXISTS (SELECT FROM pg_temp.incoming i WHERE
       (kind IN ('conversations','gruppen','volume') AND room IS NULL) OR
       (kind IN ('messages','gruppen_nachrichten') AND msg IS NULL) OR
       (kind IN ('attachments','attachment_chunks','volume_file') AND file_id IS NULL) OR
       (kind='skills' AND skill IS NULL) OR (kind='goals' AND book IS NULL))
    OR (SELECT count(*) FROM pg_temp.incoming) <>
       (SELECT count(*) FROM cloud.personal_move_items WHERE account_id=(SELECT owner_id FROM pg_temp.recipient))
  THEN RAISE EXCEPTION 'incomplete mapping'; END IF;
END $audit$;
