BEGIN;
CREATE TABLE enterprise_mail_cursor (
 mailbox text PRIMARY KEY, validity text NOT NULL, next_uid bigint NOT NULL, checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE enterprise_jobs ADD event_key text UNIQUE;
ALTER TABLE enterprise_jobs ADD criterion text;
ALTER TABLE enterprise_jobs ADD approval_at timestamptz;
UPDATE enterprise_workspace SET revision=3;
COMMIT;
