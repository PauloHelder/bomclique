import {notifyInbox} from './live'
export interface Env {
  HUB?: DurableObjectNamespace;
  VECTOR?: VectorizeIndex;
  PLATFORM_ADMIN_IDS?: string;
  EVOLUTION_URL?: string;
  CHANNEL_ROUTES?: string;
  EVOLUTION_CREATE_KEY?: string;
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
export type Channel = {
  organization_id:string; id:string; phone:string; provider:'meta'|'evolution'|'fake';
  server_id:string|null; instance:string|null;
  enabled:number; send_blocked:number; version:number; credential:string|null; hook:string|null; origin:string|null; state:string;
};
type Route=Pick<Channel,'organization_id'|'id'|'phone'|'provider'|'origin'|'server_id'>;
export async function serverGrant(e:Env,c:Route){
  return query(e,c.organization_id)(`SELECT s.status,s.addresses FROM evolution_servers s
    JOIN evolution_access a ON a.server=s.id WHERE a.organization_id=? AND s.id=? AND s.origin=?`,
    c.server_id,c.origin).first<{status:string;addresses:string|null}>();
}
export async function authorized(e:Env,c:Route) {
  if(c.provider==='evolution' && c.server_id){
    const grant=await serverGrant(e,c);
    if(grant?.status==='approved')return true;
    if(grant?.status!=='legacy')return false;
  }
  if(c.id==='main') return e.MODE==='local' || (c.organization_id===e.TEST_ORG && c.phone===e.TEST_PHONE_ID);
  if(c.provider==='fake') return e.MODE==='local';
  if(c.phone===e.TEST_PHONE_ID || (c.provider==='evolution' && c.origin!==e.EVOLUTION_URL)) return false;
  return JSON.parse(e.CHANNEL_ROUTES || '{}')[c.phone]===c.organization_id;
}
// Non-main IDs are scoped without rewriting any legacy foreign keys.
export const scoped = (c:Channel,id:string) => c.id==='main'?id:JSON.stringify([c.provider,c.id,id]);
async function route(e:Env,phone:string){
  const c=await e.DB.prepare('SELECT * FROM channels WHERE phone=?').bind(phone).first<Channel>();
  return c && await authorized(e,c) ? c : null;
}
export async function receive(e: Env, phone: string, external: string, from: string, name: string, body: string | null, time: number) {
  const channel=await route(e,phone);
  if (!channel?.enabled) return;
  const recipient=from;
  from=scoped(channel,from);
  external=scoped(channel,external);
  const {
      organization_id: o,
      id: c
    } = channel,
    q = query(e, o),
    id = uuid(),
    contact = uuid();
  const conv = "SELECT v.id FROM conversations v JOIN contact_identities i ON i.organization_id=v.organization_id AND i.contact=v.contact WHERE v.organization_id=? AND v.channel=? AND i.id=?";
  try {
    await batch(e, [q("INSERT INTO incoming_events(organization_id,id,channel,kind) VALUES(?,?,?,?)", external, c, body ? 'text' : 'media'), q("INSERT INTO contacts(organization_id,id,name) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM contact_identities WHERE organization_id=? AND id=?)", contact, name || from, o, from), q("INSERT OR IGNORE INTO contact_identities(organization_id,id,contact,recipient) VALUES(?,?,?,?)", from, contact, recipient), q(`INSERT INTO conversations(organization_id,id,channel,contact,last_in,mode,unread,handoff)
 SELECT ?,?,?,contact,min(?,unixepoch()),?,1,? FROM contact_identities WHERE organization_id=? AND id=?
 ON CONFLICT(organization_id,channel,contact) DO UPDATE SET last_in=max(last_in,excluded.last_in),updated=unixepoch(),unread=unread+1,
 handoff=CASE WHEN excluded.mode='human' AND mode!='human' THEN 'media' ELSE handoff END,
 preference=CASE WHEN mode='closed' THEN 'ai' ELSE preference END,
 mode=CASE WHEN excluded.mode='human' THEN 'human' WHEN mode='closed' THEN 'ai' ELSE mode END,
 version=version+CASE WHEN excluded.mode='human' OR mode='closed' THEN 1 ELSE 0 END`, uuid(), c, time, body ? 'ai' : 'human', body?null:'media',o, from), q(`INSERT INTO messages(organization_id,id,conversation,external,body,author,status) VALUES(?,?,(${conv}),?,?,'contact','received')`, id, o, c, from, external, body || 'Conteúdo não suportado • Atendimento humano necessário'), q(`INSERT INTO pending_jobs(organization_id,id,conversation,version,kind) SELECT ?,?,id,version,'ai' FROM conversations WHERE organization_id=? AND id=(${conv}) AND mode='ai' AND transport IS NULL
 AND EXISTS(SELECT 1 FROM channels ch WHERE ch.organization_id=conversations.organization_id AND ch.id=conversations.channel AND ch.enabled=1 AND ch.send_blocked=0)`, id, o, o, c, from), q("UPDATE channels SET received=unixepoch(),last_event=unixepoch() WHERE organization_id=? AND id=? AND enabled=1 AND phone=?",c,phone), q("INSERT INTO booking_checks(organization_id,id,valid) VALUES(?,?,changes()=1)",uuid())]).then(async r => {
      await notifyInbox(e,o,undefined,id);
      if (r[5].meta.changes) await publish(e, o, id);
    });
  } catch (err) {
    if (!(await q("SELECT 1 FROM incoming_events WHERE organization_id=? AND id=?", external).first())) throw err;
  }
}
export function applyReceipt(e:Env,o:string,channel:string,external:string) {
  return query(e,o)(`UPDATE messages AS m SET (status,callback_code)=
    (SELECT status,code FROM receipts WHERE organization_id=?1 AND channel=?2 AND external=?3)
    WHERE organization_id=?1 AND external=?3 AND author!='contact'
    AND conversation IN (SELECT id FROM conversations WHERE organization_id=?1 AND channel=?2)
    AND EXISTS(SELECT 1 FROM receipts r WHERE r.organization_id=?1 AND r.channel=?2 AND r.external=?3
    AND (m.status='accepted' OR (m.status='sent' AND r.status!='sent') OR (m.status='delivered' AND r.status='read')))`,channel,external);
}
export async function delivery(e: Env, phone: string, id: string, status: string,code:number|null=null) {
  const c=await route(e,phone);
  if(!c || !['sent','failed','delivered','read'].includes(status)) return;
  const o=c.organization_id,q=query(e,o),external=scoped(c,id);
  const results=await batch(e,[
    q(`INSERT INTO receipts(organization_id,channel,external,status,code) VALUES(?,?,?,?,?)
      ON CONFLICT DO UPDATE SET status=excluded.status,code=excluded.code
      WHERE (status='sent' AND excluded.status!='sent') OR (status='delivered' AND excluded.status='read')`,c.id,external,status,code),
    q("UPDATE channels SET last_event=unixepoch(),last_delivery=?2,error=CASE WHEN ?4=131030 AND enabled=1 AND send_blocked=0 THEN '131030' ELSE error END WHERE organization_id=?1 AND id=?3 AND changes()=1",status,c.id,code),
    applyReceipt(e,o,c.id,external)
  ]);
  if(results[2].meta.changes){
    const m=await q("SELECT conversation FROM messages WHERE organization_id=? AND external=?",external).first<{conversation:string}>();
    if(m)await notifyInbox(e,o,m.conversation);
  }
}
export async function takeover(e: Env, o: string, id: string, mode: string, user: string) {
  const q = query(e, o);
  const result=await batch(e, [q("UPDATE conversations SET mode=?2,preference=?2,owner=?3,handoff=NULL,version=version+1,updated=unixepoch() WHERE organization_id=?1 AND id=?4 AND (?2!='ai' OR transport IS NULL) AND EXISTS(SELECT 1 FROM channels c WHERE c.organization_id=conversations.organization_id AND c.id=conversations.channel AND c.archived_at IS NULL)", mode, mode === 'human' ? user : null, id), q("INSERT INTO audit_logs(organization_id,id,action,actor) SELECT ?,?,?,? WHERE changes()=1", uuid(), mode + ':' + id, user)]);
  if(result[0].meta.changes)await notifyInbox(e,o,id)
  return result
}
