-- 0006 used enabled=0 with an error for automatic suspensions.
-- Administrative disable explicitly cleared error. Keep those channels offline.
ALTER TABLE channels ADD COLUMN send_blocked INTEGER NOT NULL DEFAULT 0 CHECK(send_blocked IN (0,1));
UPDATE channels SET enabled=1,send_blocked=1
 WHERE enabled=0 AND error IN ('190','131031','auth');

CREATE TRIGGER channel_send_fence AFTER UPDATE OF send_blocked ON channels
WHEN NEW.send_blocked<>OLD.send_blocked BEGIN
 -- Cancel pending work on suspension. Unblocking increments channels.version,
 -- so the existing channel_fence already invalidates old work on resumption.
 UPDATE conversations SET version=version+1 WHERE organization_id=NEW.organization_id AND channel=NEW.id
 AND NEW.version=OLD.version;
 -- Release only failures attributable to this channel. Never release unknown
 -- deliveries or recipient-specific failures such as Meta 131030.
 UPDATE conversations SET transport=NULL WHERE NEW.send_blocked=0
 AND organization_id=NEW.organization_id AND channel=NEW.id AND transport='failed'
 AND CASE WHEN json_valid(diagnostic) THEN
   json_extract(diagnostic,'$.metaCode') IN (190,131031)
   OR (json_extract(diagnostic,'$.httpStatus') IN (401,403)
       AND coalesce(json_extract(diagnostic,'$.metaCode'),0)<>131030)
 END;
END;

DROP TRIGGER channel_failure;
CREATE TRIGGER channel_failure AFTER UPDATE OF status ON messages
WHEN NEW.author!='contact' AND NEW.status='failed' AND OLD.status IN ('accepted','sent') BEGIN
 UPDATE conversations SET transport='failed',diagnostic=json_object('metaCode',NEW.callback_code),version=version+1
 WHERE organization_id=NEW.organization_id AND id=NEW.conversation AND transport IS NULL
 AND EXISTS(SELECT 1 FROM pending_jobs j WHERE j.organization_id=NEW.organization_id
 AND j.conversation=NEW.conversation AND j.version=conversations.version AND (j.id=NEW.id OR j.lease=NEW.id));
 UPDATE channels SET send_blocked=1,error=CAST(NEW.callback_code AS TEXT),state='error'
 WHERE organization_id=NEW.organization_id AND NEW.callback_code IN (190,131031)
 AND id=(SELECT channel FROM conversations WHERE organization_id=NEW.organization_id AND id=NEW.conversation);
END;
