CREATE TABLE evolution_servers (
 id TEXT PRIMARY KEY NOT NULL,
 name TEXT NOT NULL,
 origin TEXT NOT NULL UNIQUE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','disabled','legacy')),
 addresses TEXT,
 version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE evolution_access (
 server TEXT NOT NULL REFERENCES evolution_servers(id) ON DELETE CASCADE,
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 PRIMARY KEY(server,organization_id)
);
CREATE INDEX evolution_org ON evolution_access(organization_id,server);
ALTER TABLE channels ADD COLUMN server_id TEXT REFERENCES evolution_servers(id);
ALTER TABLE channels ADD COLUMN instance TEXT;
-- Keep legacy routing keys, secrets and webhook paths stable until explicit approval.
INSERT INTO evolution_servers(id,name,origin,status)
 SELECT lower(hex(randomblob(16))),substr(origin,9),origin,'legacy'
 FROM channels WHERE provider='evolution' AND origin IS NOT NULL GROUP BY origin;
UPDATE channels SET instance=substr(phone,5),
 server_id=(SELECT id FROM evolution_servers WHERE origin=channels.origin)
 WHERE provider='evolution';
INSERT INTO evolution_access(server,organization_id)
 SELECT DISTINCT server_id,organization_id FROM channels WHERE server_id IS NOT NULL;
CREATE UNIQUE INDEX evolution_instance ON channels(server_id,instance) WHERE server_id IS NOT NULL;
CREATE TRIGGER evolution_server_fence AFTER UPDATE OF status,origin ON evolution_servers BEGIN
 UPDATE channels SET version=version+1,state='unchecked' WHERE server_id=NEW.id;
END;
CREATE TRIGGER evolution_access_fence AFTER DELETE ON evolution_access BEGIN
 UPDATE channels SET version=version+1,state='unchecked' WHERE server_id=OLD.server AND organization_id=OLD.organization_id;
END;
CREATE TRIGGER evolution_origin_guard BEFORE UPDATE OF origin ON evolution_servers
 WHEN NEW.origin<>OLD.origin AND EXISTS(SELECT 1 FROM channels WHERE server_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'server in use'); END;
CREATE TRIGGER evolution_channel_guard BEFORE INSERT ON channels WHEN NEW.server_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM evolution_servers s JOIN evolution_access a ON a.server=s.id
 WHERE s.id=NEW.server_id AND s.origin=NEW.origin AND s.status='approved' AND a.organization_id=NEW.organization_id)
 BEGIN SELECT RAISE(ABORT,'server unavailable'); END;
