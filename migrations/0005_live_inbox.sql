ALTER TABLE conversations ADD COLUMN preference TEXT NOT NULL DEFAULT 'ai' CHECK(preference IN ('ai','human','closed'));
ALTER TABLE conversations ADD COLUMN transport TEXT CHECK(transport IN ('failed','unknown'));
ALTER TABLE conversations ADD COLUMN diagnostic TEXT;
ALTER TABLE conversations ADD COLUMN handoff TEXT;
ALTER TABLE conversations ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
UPDATE conversations SET preference=mode;

-- Existing ambiguous failures stay suspended until an operator reviews them.
UPDATE conversations SET transport=(SELECT j.state FROM pending_jobs j
 WHERE j.organization_id=conversations.organization_id AND j.conversation=conversations.id
 AND j.version=conversations.version-1 AND j.state IN ('failed','unknown') ORDER BY j.rowid DESC LIMIT 1)
 WHERE mode='human' AND owner IS NULL;
UPDATE conversations SET diagnostic=(SELECT reason FROM pending_jobs j WHERE j.organization_id=conversations.organization_id
 AND j.conversation=conversations.id AND j.version=conversations.version-1 AND j.state=conversations.transport ORDER BY j.rowid DESC LIMIT 1)
 WHERE transport IS NOT NULL;

CREATE TRIGGER inbox_changed AFTER UPDATE OF version,unread,transport,handoff ON conversations BEGIN
 UPDATE conversations SET revision=revision+1 WHERE organization_id=NEW.organization_id AND id=NEW.id;
END;
CREATE TRIGGER inbox_message AFTER INSERT ON messages BEGIN
 UPDATE conversations SET revision=revision+1 WHERE organization_id=NEW.organization_id AND id=NEW.conversation;
END;
CREATE TRIGGER inbox_status AFTER UPDATE OF status ON messages WHEN OLD.status<>NEW.status BEGIN
 UPDATE conversations SET revision=revision+1 WHERE organization_id=NEW.organization_id AND id=NEW.conversation;
END;
CREATE TRIGGER inbox_phase AFTER UPDATE OF phase ON pending_jobs WHEN OLD.phase IS NOT NEW.phase BEGIN
 UPDATE conversations SET revision=revision+1 WHERE organization_id=NEW.organization_id AND id=NEW.conversation;
END;
CREATE TRIGGER inbox_fence AFTER UPDATE OF version ON conversations WHEN NEW.version<>OLD.version BEGIN
 UPDATE messages SET status='cancelled' WHERE organization_id=NEW.organization_id AND conversation=NEW.id AND author='human'
 AND id IN (SELECT id FROM pending_jobs WHERE organization_id=NEW.organization_id AND conversation=NEW.id
 AND version<>NEW.version AND state IN ('ready','working','retry'));
 UPDATE pending_jobs SET state='cancelled',reason='version/window/channel' WHERE organization_id=NEW.organization_id
 AND conversation=NEW.id AND version<>NEW.version AND state IN ('ready','working','retry');
END;
CREATE INDEX inbox_recent ON messages(organization_id,conversation,author,created);
