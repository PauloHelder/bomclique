CREATE TABLE settings (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), provider TEXT DEFAULT 'workers', secret TEXT, budget INTEGER DEFAULT 40, calendar_secret TEXT, calendar_owner TEXT, oauth TEXT, expires INTEGER, zone TEXT DEFAULT 'Africa/Luanda',
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE profiles (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), config TEXT NOT NULL, revision INTEGER DEFAULT 1,
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE assignments (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), profile TEXT NOT NULL,
 FOREIGN KEY(organization_id,id) REFERENCES channels(organization_id,id),
 FOREIGN KEY(organization_id,profile) REFERENCES profiles(organization_id,id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE documents (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), title TEXT, category TEXT, content TEXT, version INTEGER, state TEXT, visibility TEXT, updated INTEGER DEFAULT(unixepoch()),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE chunks (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), doc TEXT, version INTEGER, pos INTEGER, content TEXT, hash TEXT, model TEXT, state TEXT, UNIQUE(organization_id,doc,version,pos),
 FOREIGN KEY(organization_id,doc) REFERENCES documents(organization_id,id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE tasks (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), kind TEXT, target TEXT, version INTEGER, state TEXT DEFAULT 'pending', due INTEGER DEFAULT(unixepoch()), tries INTEGER DEFAULT 0, UNIQUE(organization_id,kind,target,version), UNIQUE(id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE services (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), name TEXT, description TEXT, price INTEGER, duration INTEGER, conditions TEXT, active INTEGER, version INTEGER DEFAULT 1, UNIQUE(organization_id,name),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE resources (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), name TEXT, rules TEXT, calendar TEXT, version INTEGER DEFAULT 1,
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE appointments (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), resource TEXT, service TEXT, contact TEXT, start INTEGER, end INTEGER, status TEXT, sync TEXT, version INTEGER DEFAULT 1, calendar TEXT,
 FOREIGN KEY(organization_id,contact) REFERENCES contacts(organization_id,id),
 FOREIGN KEY(organization_id,service) REFERENCES services(organization_id,id),
 FOREIGN KEY(organization_id,resource) REFERENCES resources(organization_id,id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE slots (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), resource TEXT, slot INTEGER, appointment TEXT, UNIQUE(organization_id,resource,slot),
 FOREIGN KEY(organization_id,appointment) REFERENCES appointments(organization_id,id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE leads (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), stage TEXT, summary TEXT, memory TEXT, updated INTEGER DEFAULT(unixepoch()), turns INTEGER DEFAULT 1,
 FOREIGN KEY(organization_id,id) REFERENCES conversations(organization_id,id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE offers (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), conversation TEXT, service TEXT, version INTEGER, item TEXT, qty INTEGER, price INTEGER, conditions TEXT, total INTEGER CHECK(total=qty*price), expires INTEGER, status TEXT,
 FOREIGN KEY(organization_id,conversation) REFERENCES conversations(organization_id,id),
 FOREIGN KEY(organization_id,service) REFERENCES services(organization_id,id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE orders (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), offer TEXT, status TEXT DEFAULT 'pending_payment', UNIQUE(organization_id,offer),
 FOREIGN KEY(organization_id,offer) REFERENCES offers(organization_id,id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE runs (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), conversation TEXT, agent TEXT, tool TEXT, sources TEXT, reply TEXT, reason TEXT, valid INTEGER NOT NULL CHECK(valid=1),
 FOREIGN KEY(organization_id,conversation) REFERENCES conversations(organization_id,id),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE meter (
 organization_id TEXT NOT NULL REFERENCES organizations(id), id TEXT NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), calls INTEGER DEFAULT 1,tokens INTEGER DEFAULT 0, dimensions INTEGER DEFAULT 0, queued INTEGER DEFAULT 0,
 PRIMARY KEY(organization_id,id)
);
CREATE INDEX tasks_due ON tasks(state,due);
CREATE INDEX day_bookings ON appointments(organization_id,resource,start);
CREATE INDEX by_contact ON appointments(organization_id,contact,start);
CREATE INDEX recent_runs ON runs(organization_id,conversation,created);
CREATE INDEX recent_offers ON offers(organization_id,conversation,created);
ALTER TABLE pending_jobs ADD COLUMN phase TEXT;
ALTER TABLE pending_jobs ADD COLUMN changed INTEGER;
CREATE TRIGGER job_phase AFTER UPDATE OF state ON pending_jobs BEGIN
 UPDATE pending_jobs SET changed=unixepoch(),phase=NEW.state WHERE organization_id=NEW.organization_id AND id=NEW.id;
END;
CREATE TRIGGER invalidate_agent AFTER UPDATE ON agents BEGIN
 UPDATE conversations SET version=version+1 WHERE organization_id=NEW.organization_id AND mode='ai';
END;
CREATE TRIGGER clean_memory AFTER UPDATE OF version ON conversations WHEN NEW.version<>OLD.version BEGIN
 UPDATE leads SET memory='{}',turns=0 WHERE organization_id=NEW.organization_id AND id=NEW.id;
END;
