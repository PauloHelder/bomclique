CREATE TABLE user(id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, emailVerified INTEGER NOT NULL, image TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
CREATE TABLE session(id TEXT PRIMARY KEY NOT NULL, token TEXT NOT NULL UNIQUE, userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, expiresAt INTEGER NOT NULL, ipAddress TEXT, userAgent TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
CREATE TABLE account(id TEXT PRIMARY KEY NOT NULL, accountId TEXT NOT NULL, providerId TEXT NOT NULL, userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, accessToken TEXT, refreshToken TEXT, idToken TEXT, accessTokenExpiresAt INTEGER, refreshTokenExpiresAt INTEGER, scope TEXT, password TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
CREATE TABLE verification(id TEXT PRIMARY KEY NOT NULL, identifier TEXT NOT NULL, value TEXT NOT NULL, expiresAt INTEGER NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
CREATE INDEX sessions_user ON session(userId);
CREATE UNIQUE INDEX oauth ON account(providerId,accountId);
CREATE INDEX verification_lookup ON verification(identifier);
CREATE TABLE organizations(id TEXT PRIMARY KEY,name TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()));
CREATE TABLE memberships(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 role TEXT NOT NULL CHECK(role IN ('owner','admin','agent')), FOREIGN KEY(id) REFERENCES user(id),PRIMARY KEY(organization_id,id));
CREATE TABLE channels(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 phone TEXT NOT NULL UNIQUE,PRIMARY KEY(organization_id,id));
CREATE TABLE contacts(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 name TEXT NOT NULL,e164 TEXT,PRIMARY KEY(organization_id,id));
CREATE TABLE contact_identities(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 contact TEXT NOT NULL,PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,contact) REFERENCES contacts(organization_id,id));
CREATE TABLE conversations(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 channel TEXT NOT NULL,contact TEXT NOT NULL,mode TEXT DEFAULT 'ai' CHECK(mode IN ('ai','human','closed')),version INTEGER DEFAULT 0,owner TEXT,unread INTEGER DEFAULT 0,last_in INTEGER NOT NULL,updated INTEGER DEFAULT(unixepoch()),UNIQUE(organization_id,channel,contact),PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,contact) REFERENCES contacts(organization_id,id),
 FOREIGN KEY(organization_id,channel) REFERENCES channels(organization_id,id),
 FOREIGN KEY(organization_id,owner) REFERENCES memberships(organization_id,id));
CREATE TABLE messages(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 conversation TEXT NOT NULL,external TEXT,body TEXT NOT NULL,author TEXT NOT NULL,status TEXT NOT NULL,UNIQUE(organization_id,external),PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,conversation) REFERENCES conversations(organization_id,id));
CREATE TABLE agents(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 name TEXT NOT NULL,instructions TEXT NOT NULL,active INTEGER NOT NULL CHECK(active IN (0,1)),UNIQUE(organization_id),PRIMARY KEY(organization_id,id));
CREATE TABLE knowledge_sources(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 name TEXT NOT NULL,PRIMARY KEY(organization_id,id));
CREATE TABLE knowledge_items(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 source TEXT NOT NULL,question TEXT NOT NULL,answer TEXT NOT NULL,keywords TEXT NOT NULL,PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,source) REFERENCES knowledge_sources(organization_id,id));
CREATE TABLE incoming_events(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 channel TEXT NOT NULL,kind TEXT NOT NULL,PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,channel) REFERENCES channels(organization_id,id));
CREATE TABLE pending_jobs(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 conversation TEXT NOT NULL,version INTEGER NOT NULL,kind TEXT NOT NULL,state TEXT DEFAULT 'ready',tries INTEGER DEFAULT 0,due INTEGER DEFAULT(unixepoch()),lease TEXT,reason TEXT,PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,conversation) REFERENCES conversations(organization_id,id),
 FOREIGN KEY(organization_id,id) REFERENCES messages(organization_id,id));
CREATE TABLE outbound_attempts(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 job TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,job) REFERENCES pending_jobs(organization_id,id));
CREATE TABLE audit_logs(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 action TEXT NOT NULL,actor TEXT,PRIMARY KEY(organization_id,id));
CREATE TABLE usage(
 organization_id TEXT NOT NULL REFERENCES organizations(id),id TEXT NOT NULL,created INTEGER DEFAULT(unixepoch()),
 calls INTEGER DEFAULT 1,PRIMARY KEY(organization_id,id));
CREATE INDEX mine ON memberships(id);
CREATE UNIQUE INDEX job_key ON pending_jobs(id);
CREATE INDEX due_jobs ON pending_jobs(state,due);
CREATE INDEX inbox ON conversations(organization_id,updated,id);
CREATE INDEX history ON messages(organization_id,conversation,created,id);
CREATE INDEX faq ON knowledge_items(organization_id,keywords);
CREATE INDEX identity_contact ON contact_identities(organization_id,contact);
