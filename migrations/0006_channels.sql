-- Legacy main keeps its routing key, message IDs and contact identities.
ALTER TABLE channels ADD COLUMN name TEXT NOT NULL DEFAULT 'WhatsApp';
ALTER TABLE channels ADD COLUMN provider TEXT NOT NULL DEFAULT 'meta' CHECK(provider IN ('meta','evolution','fake'));
ALTER TABLE channels ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE channels ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE channels ADD COLUMN state TEXT NOT NULL DEFAULT 'unchecked';
ALTER TABLE channels ADD COLUMN checked INTEGER;
ALTER TABLE channels ADD COLUMN connected INTEGER;
ALTER TABLE channels ADD COLUMN received INTEGER;
ALTER TABLE channels ADD COLUMN last_event INTEGER;
ALTER TABLE channels ADD COLUMN last_delivery TEXT;
ALTER TABLE channels ADD COLUMN error TEXT;
ALTER TABLE channels ADD COLUMN credential TEXT;
ALTER TABLE channels ADD COLUMN hook TEXT;
ALTER TABLE channels ADD COLUMN origin TEXT;
ALTER TABLE channels ADD COLUMN number TEXT;
ALTER TABLE contact_identities ADD COLUMN recipient TEXT;
ALTER TABLE messages ADD COLUMN callback_code INTEGER;
CREATE UNIQUE INDEX channel_route ON channels(id) WHERE id<>'main';
CREATE INDEX channel_threads ON conversations(organization_id,channel,updated);
CREATE TABLE receipts(
 organization_id TEXT NOT NULL,channel TEXT NOT NULL,external TEXT NOT NULL,
 status TEXT NOT NULL,code INTEGER,created INTEGER DEFAULT(unixepoch()),
 PRIMARY KEY(organization_id,channel,external),
 FOREIGN KEY(organization_id,channel) REFERENCES channels(organization_id,id));
CREATE INDEX receipt_age ON receipts(created);

CREATE TRIGGER channel_fence AFTER UPDATE OF enabled,version ON channels
WHEN NEW.enabled<>OLD.enabled OR NEW.version<>OLD.version BEGIN
 UPDATE conversations SET version=version+1 WHERE organization_id=NEW.organization_id AND channel=NEW.id;
END;

-- The receipt and outbound message can arrive in either order.
CREATE TRIGGER channel_failure AFTER UPDATE OF status ON messages
WHEN NEW.author!='contact' AND NEW.status='failed' AND OLD.status IN ('accepted','sent') BEGIN
 UPDATE conversations SET transport='failed',diagnostic=json_object('metaCode',NEW.callback_code),version=version+1
 WHERE organization_id=NEW.organization_id AND id=NEW.conversation AND transport IS NULL
 AND EXISTS(SELECT 1 FROM pending_jobs j WHERE j.organization_id=NEW.organization_id
 AND j.conversation=NEW.conversation AND j.version=conversations.version AND (j.id=NEW.id OR j.lease=NEW.id));
 UPDATE channels SET enabled=0,error=CAST(NEW.callback_code AS TEXT),state='error'
 WHERE organization_id=NEW.organization_id AND NEW.callback_code IN (190,131031)
 AND id=(SELECT channel FROM conversations WHERE organization_id=NEW.organization_id AND id=NEW.conversation);
END;
