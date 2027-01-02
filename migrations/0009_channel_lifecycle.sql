ALTER TABLE channels ADD COLUMN archived_at INTEGER;
ALTER TABLE channels ADD COLUMN webhook_link TEXT NOT NULL DEFAULT 'none'
 CHECK(webhook_link IN ('none','linked','unknown'));
ALTER TABLE channels ADD COLUMN operation_id TEXT;
ALTER TABLE channels ADD COLUMN operation_until INTEGER NOT NULL DEFAULT 0;

-- Earlier versions generated a secret even before webhook/set. A secret alone
-- cannot tell us if a remote webhook was installed.
UPDATE channels SET webhook_link='unknown' WHERE provider='evolution';
CREATE INDEX channel_incoming ON incoming_events(organization_id,channel);
CREATE INDEX channel_receipts ON receipts(organization_id,channel);

-- All messages, attempts and reply jobs belong to a conversation by foreign key.
CREATE VIEW channel_lifecycle AS
 SELECT c.organization_id,c.id,
   c.operation_until>unixepoch() AS busy,
   (c.received IS NOT NULL OR c.last_delivery IS NOT NULL
    OR EXISTS(SELECT 1 FROM conversations v WHERE v.organization_id=c.organization_id AND v.channel=c.id)
    OR EXISTS(SELECT 1 FROM incoming_events i WHERE i.organization_id=c.organization_id AND i.channel=c.id)
    OR EXISTS(SELECT 1 FROM receipts r WHERE r.organization_id=c.organization_id AND r.channel=c.id)) AS used
 FROM channels c;

-- Recheck at write time, including the race with an inbound message or a
-- concurrent webhook operation. D1 rolls back the whole batch on failure.
CREATE TRIGGER guard_channel_delete BEFORE DELETE ON channels
 WHEN OLD.id='main' OR OLD.webhook_link<>'none' OR OLD.archived_at IS NOT NULL
 OR EXISTS(SELECT 1 FROM channel_lifecycle l WHERE l.organization_id=OLD.organization_id AND l.id=OLD.id AND (l.busy OR l.used))
 BEGIN SELECT RAISE(ABORT,'channel protected'); END;

CREATE TRIGGER guard_channel_route BEFORE UPDATE OF phone,instance,server_id,origin,provider ON channels
 WHEN OLD.id='main' OR OLD.provider<>'evolution' OR NEW.provider<>OLD.provider
 OR OLD.archived_at IS NOT NULL OR OLD.webhook_link<>'none'
 OR NEW.credential IS NULL OR NEW.credential IS OLD.credential OR NEW.hook IS OLD.hook
 OR EXISTS(SELECT 1 FROM channel_lifecycle l WHERE l.organization_id=OLD.organization_id AND l.id=OLD.id AND (l.busy OR l.used))
 OR NOT EXISTS(SELECT 1 FROM evolution_servers s JOIN evolution_access a ON a.server=s.id
   WHERE s.id=NEW.server_id AND s.origin=NEW.origin AND s.status='approved' AND a.organization_id=NEW.organization_id)
 BEGIN SELECT RAISE(ABORT,'channel protected'); END;
