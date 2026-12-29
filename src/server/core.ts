import {notifyInbox} from './live'
export interface Env {
  HUB?: DurableObjectNamespace;
  VECTOR?: VectorizeIndex;
  MASTER_KEY?: string;
  CALENDAR_ID?: string;
  CALENDAR_SECRET?: string;
  MAX_DOCS?: string;
  MAX_CHARS?: string;
  DB: D1Database;
  QUEUE: Queue<string>;
  AI: Ai;
  LIMIT: RateLimit;
  MODE: string;
  BASE_URL: string;
  MODEL: string;
  DAILY_AI: string;
  GRAPH_VERSION: string;
  BETTER_AUTH_SECRET: string;
  GOOGLE_ID: string;
  GOOGLE_SECRET: string;
  META_SECRET: string;
  VERIFY_TOKEN: string;
  META_TOKEN: string;
  TEST_PHONE_ID: string;
  TEST_ORG: string;
}
export const uuid = () => crypto.randomUUID();
export const query = (e: Env, org: string) => (sql: string, ...args: unknown[]) => e.DB.prepare(sql).bind(org, ...args);
export async function batch(e: Env, items: D1PreparedStatement[]) {
  const results = await e.DB.batch(items);
  console.log(JSON.stringify({
    rows_read: results.reduce((s, r) => s + r.meta.rows_read, 0),
    rows_written: results.reduce((s, r) => s + r.meta.rows_written, 0)
  }));
  return results;
}
export function words(text: string) {
  return [...new Set(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])].filter(w => !['qual', 'quais', 'para', 'como', 'voces', 'favor', 'gostaria', 'saber', 'sobre'].includes(w)).slice(0, 8);
}
export async function publish(e: Env, org: string, id: string) {
  try {
    await e.QUEUE.send(id);
    await query(e, org)("UPDATE pending_jobs SET due=unixepoch()+300 WHERE organization_id=? AND id=? AND state='ready'", id).run();
    console.log(JSON.stringify({
      job: id,
      queue_send: 1
    }));
  } catch {
    console.warn(JSON.stringify({
      job: id,
      error: 'publish'
    }));
  }
}
export async function receive(e: Env, phone: string, external: string, from: string, name: string, body: string | null, time: number) {
  const channel = await e.DB.prepare('SELECT organization_id,id FROM channels WHERE phone=?').bind(phone).first<{
    organization_id: string;
    id: string;
  }>();
  if (!channel || (e.MODE !== 'local' && (e.TEST_ORG !== channel.organization_id || e.TEST_PHONE_ID !== phone))) return;
  const {
      organization_id: o,
      id: c
    } = channel,
    q = query(e, o),
    id = uuid(),
    contact = uuid();
  const conv = "SELECT v.id FROM conversations v JOIN contact_identities i ON i.organization_id=v.organization_id AND i.contact=v.contact WHERE v.organization_id=? AND v.channel=? AND i.id=?";
  try {
    await batch(e, [q("INSERT INTO incoming_events(organization_id,id,channel,kind) VALUES(?,?,?,?)", external, c, body ? 'text' : 'media'), q("INSERT INTO contacts(organization_id,id,name) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM contact_identities WHERE organization_id=? AND id=?)", contact, name || from, o, from), q("INSERT OR IGNORE INTO contact_identities(organization_id,id,contact) VALUES(?,?,?)", from, contact), q(`INSERT INTO conversations(organization_id,id,channel,contact,last_in,mode,unread,handoff)
 SELECT ?,?,?,contact,min(?,unixepoch()),?,1,? FROM contact_identities WHERE organization_id=? AND id=?
 ON CONFLICT(organization_id,channel,contact) DO UPDATE SET last_in=max(last_in,excluded.last_in),updated=unixepoch(),unread=unread+1,
 handoff=CASE WHEN excluded.mode='human' AND mode!='human' THEN 'media' ELSE handoff END,
 preference=CASE WHEN mode='closed' THEN 'ai' ELSE preference END,
 mode=CASE WHEN excluded.mode='human' THEN 'human' WHEN mode='closed' THEN 'ai' ELSE mode END,
 version=version+CASE WHEN excluded.mode='human' OR mode='closed' THEN 1 ELSE 0 END`, uuid(), c, time, body ? 'ai' : 'human', body?null:'media',o, from), q(`INSERT INTO messages(organization_id,id,conversation,external,body,author,status) VALUES(?,?,(${conv}),?,?,'contact','received')`, id, o, c, from, external, body || 'Conteúdo não suportado • Atendimento humano necessário'), q(`INSERT INTO pending_jobs(organization_id,id,conversation,version,kind) SELECT ?,?,id,version,'ai' FROM conversations WHERE organization_id=? AND id=(${conv}) AND mode='ai' AND transport IS NULL`, id, o, o, c, from)]).then(async r => {
      await notifyInbox(e,o,undefined,id);
      if (r[5].meta.changes) await publish(e, o, id);
    });
  } catch (err) {
    if (!(await q("SELECT 1 FROM incoming_events WHERE organization_id=? AND id=?", external).first())) throw err;
  }
}
export async function delivery(e: Env, phone: string, id: string, status: string) {
  if (e.MODE !== 'local' && (!e.TEST_ORG || phone !== e.TEST_PHONE_ID ||
    !await query(e, e.TEST_ORG)("SELECT 1 FROM channels WHERE organization_id=? AND phone=?",phone).first())) return;
  const rank = ['accepted', 'sent', 'failed', 'delivered', 'read'];
  if (!rank.includes(status)) return;
  const changed=await e.DB.prepare(`UPDATE messages SET status=? WHERE organization_id=(SELECT organization_id FROM channels WHERE phone=?) AND external=? AND author!='contact' AND status IN ('${rank.slice(0, rank.indexOf(status)).filter(s=>s!=='failed').join("','")}') RETURNING organization_id,conversation,id`).bind(status, phone, id).first<{organization_id:string,conversation:string,id:string}>();
  if(changed){
    const {organization_id:o,conversation:v}=changed
    if(status==='failed')await query(e,o)(`UPDATE conversations SET transport='failed',diagnostic=NULL,version=version+1
      WHERE organization_id=?1 AND id=?2 AND transport IS NULL AND EXISTS(
      SELECT 1 FROM pending_jobs j WHERE j.organization_id=?1 AND j.conversation=?2 AND j.version=conversations.version AND (j.id=?3 OR j.lease=?3))`,v,changed.id).run()
    await notifyInbox(e,o,v)
  }
}
export async function takeover(e: Env, o: string, id: string, mode: string, user: string) {
  const q = query(e, o);
  const result=await batch(e, [q("UPDATE conversations SET mode=?2,preference=?2,owner=?3,handoff=NULL,version=version+1,updated=unixepoch() WHERE organization_id=?1 AND id=?4 AND (?2!='ai' OR transport IS NULL)", mode, mode === 'human' ? user : null, id), q("INSERT INTO audit_logs(organization_id,id,action,actor) SELECT ?,?,?,? WHERE changes()=1", uuid(), mode + ':' + id, user)]);
  if(result[0].meta.changes)await notifyInbox(e,o,id)
  return result
}
