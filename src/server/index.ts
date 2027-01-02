import {listServers,manageServer} from './servers';
import { Hono } from 'hono';
import { z } from 'zod';
import { auth } from './auth';
import { query, uuid, batch, receive, publish, takeover, words, type Env } from './core';
import { consume, reconcile } from './jobs';
import {channels,configure} from './channels';
import { evolutionWebhook, webhook } from './webhook';
import {mutate,overview} from './studio';
import {callback} from './calendar';
import {Fault} from './intelligence';
import {respond} from './engine';
import {work,recover} from './tasks';
import { notifyInbox } from './live'
export { InboxHub } from './live'
type App = {
  Bindings: Env;
  Variables: {
    sessionId:string;
    expires:number;
    user: string;
    org: string;
    role: string;
  };
};
const app = new Hono<App>();
// Colleagues on one network must not exhaust each other's live read allowance.
const inboxRead=(path:string,method:string)=>method==='GET'?/^\/api\/o\/[^/]+\/(live|chats|chat|history|details|dashboard|context)$/.test(path):method==='POST'&&/^\/api\/o\/[^/]+\/read$/.test(path);
const name = z.string().trim().min(1).max(100),
  body = z.string().trim().min(1).max(4000);
app.onError((err, c) => {
  if(err instanceof Fault)return c.json({error:({instanceMissing:'Instância Evolution inexistente (HTTP 404). Verifique o servidor e o nome da instância.',channelUsed:'Canal com histórico ou webhook vinculado ou por verificar. Verifique o webhook ou arquive o canal e crie outro.',channelBusy:'Existe uma operação em curso. Aguarde a conclusão.',credentialRequired:'Introduza novamente a chave da instância para corrigir o destino.',quota:'Limite diário ou de conversa atingido.',busy:'Horário indisponível.',config:'Verifique a configuração da integração.',conflict:'Conflito de versão ou horário. Actualize os dados.',provider:'Fornecedor indisponível.',invalid:'Dados inválidos.',timeout:'Tempo esgotado.',permission:'Operação não autorizada.'})[err.code]},err.code==='instanceMissing'?404:409)
  if (err instanceof z.ZodError || err instanceof SyntaxError) return c.json({
    error: 'Verifique os campos enviados.'
  }, 400);
  console.error(err.name);
  return c.json({
    error: 'Não foi possível concluir a operação.'
  }, 500);
});
app.use('*', async (c, next) => {
  const correlation_id = uuid(),
    start = Date.now();
  c.header('Cache-Control', 'private, no-store');
  c.header('X-Request-ID', correlation_id);
  if (c.env.MODE === 'local' && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(c.req.url).hostname)) return c.text('Local only', 403);
  if (!inboxRead(c.req.path,c.req.method)&&!(await c.env.LIMIT.limit({
    key: c.req.header('CF-Connecting-IP') || 'local'
  })).success) return c.json({
    error: 'Tente mais tarde.'
  }, 429);
  if (c.req.method !== 'GET' && c.req.path !== '/api/webhook' && !/^\/api\/evolution\/[a-f0-9-]+$/.test(c.req.path) && c.req.header('Origin') !== c.env.BASE_URL) return c.json({
    error: 'Origem inválida.'
  }, 403);
  await next();
  console.log(JSON.stringify({
    correlation_id,
    status: c.res.status,
    wall_ms: Date.now() - start
  }));
});
app.get('/api/config', c => c.json({
  local: c.env.MODE === 'local'
}));
app.on(['GET', 'POST'], '/api/auth/*', c => auth(c.env).handler(c.req.raw));
app.get('/api/webhook', c => {
  const p = c.req.query();
  return c.env.VERIFY_TOKEN && p['hub.mode'] === 'subscribe' && p['hub.verify_token'] === c.env.VERIFY_TOKEN && p['hub.challenge'] ? c.text(p['hub.challenge']) : c.text('Forbidden', 403);
});
app.post('/api/evolution/:id',async c=>new Response(null,{status:await evolutionWebhook(c.env,c.req.raw,c.req.param('id'))}));
app.post('/api/webhook', async c => new Response(null, {
  status: await webhook(c.env, c.req.raw)
}));
app.use('/api/*', async (c, next) => {
  const session = await auth(c.env).api.getSession({
    query:{disableRefresh:c.req.method==='GET'},headers: c.req.raw.headers
  });
  if(inboxRead(c.req.path,c.req.method)){
    const key=session?'inbox:'+session.user.id:(c.req.header('CF-Connecting-IP')||'local')
    if(!(await c.env.LIMIT.limit({key})).success)return c.json({error:'Tente mais tarde.'},429)
  }
  if (!session) return c.json({
    error: 'Inicie sessão.'
  }, 401);
  c.set('sessionId',session.session.id);c.set('expires',session.session.expiresAt.getTime());
  c.set('user', session.user.id);
  await next();
});
app.get('/api/calendar/callback',async c=>{
 await callback(c.env,c.get('user'),c.req.query('state')||'',c.req.query('code')||'')
 c.header('Referrer-Policy','no-referrer')
 return c.redirect('/')
})
app.get('/api/orgs', async c => {
  const db = c.env.DB,
    user = c.get('user');
  if (c.env.MODE === 'local') await db.prepare("INSERT OR IGNORE INTO memberships(organization_id,id,role) SELECT id,?,'owner' FROM organizations WHERE id IN ('demo0','demo1')").bind(user).run();
  return c.json((await db.prepare("SELECT o.id,o.name,m.role FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.id=? ORDER BY o.created,o.id").bind(user).all()).results);
});
app.post('/api/orgs', async c => {
  const id = uuid(),
    q = query(c.env, id),
    title = name.parse((await c.req.json()).name);
  await batch(c.env, [q("INSERT INTO organizations(id,name) VALUES(?,?)", title), q("INSERT INTO memberships(organization_id,id,role) VALUES(?,?,'owner')", c.get('user')), q("INSERT INTO agents(organization_id,id,name,instructions,active) VALUES(?,'main','Lia','',0)"), q("INSERT INTO knowledge_sources(organization_id,id,name) VALUES(?,'main','FAQ')")]);
  return c.json({
    id
  });
});
app.use('/api/o/:org/*', async (c, next) => {
  const o = c.req.param('org')!;
  const member = await query(c.env, o)("SELECT role FROM memberships WHERE organization_id=? AND id=?", c.get('user')).first<{
    role: string;
  }>();
  if (!member || member.role === 'agent' && !['channel-list','dashboard', 'chats', 'history', 'mode', 'send', 'details','context','live','read','chat','resume'].includes(c.req.path.split('/').pop()!)) return c.json({
    error: 'Sem permissão.'
  }, 403);
  c.set('org', o);
  c.set('role', member.role);
  await next();
});
app.get('/api/o/:org/live',async c=>{
 const o=c.get('org'),hub=c.env.HUB
 if(c.req.header('Origin')!==c.env.BASE_URL||c.req.header('Upgrade')?.toLowerCase()!=='websocket')return c.text('Forbidden',403)
 if(!hub)return c.text('Unavailable',503)
 return hub.get(hub.idFromName(o)).fetch('https://hub/connect',{headers:{Upgrade:'websocket','x-org':o,'x-session':c.get('sessionId'),'x-expires':String(c.get('expires'))}})
})
app.get('/api/o/:org/studio',async c=>c.json(await overview(c.env,c.get('org'),c.req.query('section')||'',c.req.query('id'))))
app.post('/api/o/:org/studio',async c=>{
 const data=await c.req.json()
 const result=await mutate(c.env,c.get('org'),c.get('user'),data)
 if(['profile','assign','configure'].includes(data.op))await notifyInbox(c.env,c.get('org'))
 return c.json(result??{})
})
app.get('/api/o/:org/:op', async c => {
  const o = c.get('org'),
    q = query(c.env, o),
    op = c.req.param('op'),
    p = c.req.query();
  const cursor = z.coerce.number().int().positive().safe().parse(p.cursor || Number.MAX_SAFE_INTEGER);
  switch (op) {
    case 'channel-list':return c.json((await q("SELECT id,CASE WHEN archived_at IS NULL THEN name ELSE name||' (arquivado)' END name FROM channels WHERE organization_id=? ORDER BY name").all()).results);
    case 'servers':return c.json(await listServers(c.env,o,c.get('user')));
    case 'channels':return c.json(await channels(c.env,o,c.get('user')));
    case 'dashboard':
      return c.json(await q(`SELECT count(*) total,coalesce(sum(mode='ai'),0) ai,coalesce(sum(mode='human'),0) human,coalesce(sum(mode='closed'),0) closed,
 (SELECT count(*) FROM conversations WHERE organization_id=?1 AND transport IS NOT NULL) issues FROM conversations WHERE organization_id=?1`).first());
    case 'settings':
      return c.json({
        agent: await q("SELECT * FROM agents WHERE organization_id=?").first(),
        faq: (await q("SELECT * FROM knowledge_items WHERE organization_id=? LIMIT 50").all()).results,
        channel: await q("SELECT phone FROM channels WHERE organization_id=? AND id='main' AND enabled=1").first()
      });
    case 'chat':
      return c.json(await q("SELECT v.*,(SELECT name FROM channels WHERE organization_id=v.organization_id AND id=v.channel) channelName,(SELECT send_blocked FROM channels WHERE organization_id=v.organization_id AND id=v.channel) sendBlocked,(SELECT archived_at FROM channels WHERE organization_id=v.organization_id AND id=v.channel) archivedAt,t.name FROM conversations v JOIN contacts t ON t.organization_id=v.organization_id AND t.id=v.contact WHERE v.organization_id=? AND v.id=?",name.parse(p.id)).first())
    case 'chats':
      {
        const filter = z.enum(['ai', 'human', 'closed', '']).parse(p.mode || '');
        return c.json((await q(`SELECT v.*,(SELECT name FROM channels WHERE organization_id=v.organization_id AND id=v.channel) channelName,(SELECT send_blocked FROM channels WHERE organization_id=v.organization_id AND id=v.channel) sendBlocked,(SELECT archived_at FROM channels WHERE organization_id=v.organization_id AND id=v.channel) archivedAt,t.name,v.updated*1000000+v.rowid AS cursor,
 (SELECT body FROM messages WHERE organization_id=v.organization_id AND conversation=v.id ORDER BY created DESC,rowid DESC LIMIT 1) snippet
 FROM conversations v JOIN contacts t ON t.organization_id=v.organization_id AND t.id=v.contact WHERE v.organization_id=? AND t.name LIKE ? AND (?='' OR v.mode=?) AND (?='' OR v.channel=?) AND v.updated*1000000+v.rowid<? ORDER BY v.updated DESC,v.rowid DESC LIMIT 30`, '%' + (p.search || '').slice(0, 100) + '%', filter, filter,p.channel||'',p.channel||'', cursor).all()).results);
      }
    case 'history':
      {
        const id = name.parse(p.id);

        return c.json((await q(`SELECT m.*,m.rowid cursor,CASE WHEN j.state='working' THEN j.phase ELSE j.state END job,j.changed,j.due,CASE WHEN m.callback_code IS NOT NULL THEN m.callback_code WHEN json_valid(COALESCE(j.reason,outjob.reason)) THEN json_extract(COALESCE(j.reason,outjob.reason),'$.metaCode') END metaCode FROM messages m LEFT JOIN pending_jobs j ON j.organization_id=m.organization_id AND j.id=m.id LEFT JOIN outbound_attempts att ON att.organization_id=m.organization_id AND att.id=m.id LEFT JOIN pending_jobs outjob ON outjob.organization_id=att.organization_id AND outjob.id=att.job WHERE m.organization_id=? AND m.conversation=? AND m.rowid<? ORDER BY m.rowid DESC LIMIT 40`, id, cursor).all()).results.reverse());
      }
    case 'context':return c.json(await overview(c.env,o,'context',p.id))
    case 'details':
      return c.json(await q(`SELECT t.name,coalesce(i.recipient,i.id) identity,u.name owner,coalesce(json_extract(pf.config,'$.name'),a.name) agent,coalesce(json_extract(pf.config,'$.active'),a.active) active,v.created,
 (SELECT count(*) FROM messages WHERE organization_id=v.organization_id AND conversation=v.id) total
 FROM conversations v JOIN contacts t ON t.organization_id=v.organization_id AND t.id=v.contact JOIN contact_identities i ON i.organization_id=v.organization_id AND i.contact=t.id LEFT JOIN user u ON u.id=v.owner JOIN agents a ON a.organization_id=v.organization_id LEFT JOIN assignments aa ON aa.organization_id=v.organization_id AND aa.id=v.channel LEFT JOIN profiles pf ON pf.organization_id=aa.organization_id AND pf.id=aa.profile WHERE v.organization_id=? AND v.id=?`, name.parse(p.id)).first());
    default:
      return c.notFound();
  }
});
app.post('/api/o/:org/:op', async c => {
  const e = c.env,
    o = c.get('org'),
    q = query(e, o),
    p = await c.req.json(),
    op = c.req.param('op'),
    actor = c.get('user');
  const audit = q("INSERT INTO audit_logs(organization_id,id,action,actor) VALUES(?,?,?,?)", uuid(), op, actor);
  switch (op) {
    case 'servers':return c.json(await manageServer(e,o,actor,p));
    case 'channels':{
      if(!['owner','admin'].includes(c.get('role')))throw new Fault('permission');
      return c.json(await configure(e,o,actor,p));
    }
    case 'member':
      {
        const role = z.enum(['admin', 'agent']).parse(p.role);
        if (role === 'admin' && c.get('role') !== 'owner') return c.json({
          error: 'Apenas o proprietário.'
        }, 403);
        const r = await batch(e, [q("INSERT OR IGNORE INTO memberships(organization_id,id,role) SELECT ?,id,? FROM user WHERE email=?", role, z.string().email().parse(p.email).toLowerCase()), audit]);
        if (!r[0].meta.changes) return c.json({
          error: 'Conta inexistente ou já associada.'
        }, 409);
        break;
      }
    case 'channel':
      {
        const phone = name.parse(p.phone);
        if (e.MODE !== 'local' && (o !== e.TEST_ORG || phone !== e.TEST_PHONE_ID || !e.META_TOKEN)) return c.json({
          error: 'Canal não autorizado.'
        }, 403);
        if (e.MODE === 'local' && phone !== 'fake-' + o) return c.json({
          error: 'Identificador inválido.'
        }, 400);
        await batch(e, [q("INSERT INTO channels(organization_id,id,phone) VALUES(?,'main',?)", phone), audit]);
        break;
      }
    case 'test':
      {
        const channel = await q("SELECT phone FROM channels WHERE organization_id=? AND id='main' AND enabled=1").first<{
          phone: string;
        }>();
        if (!channel) return c.json({
          error: 'Configure o canal.'
        }, 409);
        if (e.MODE === 'local') await receive(e, channel.phone, uuid(), 'wa-demo', 'Amélia Costa', body.parse(p.body), Math.floor(Date.now() / 1000));else {
          const main=await q("SELECT version FROM channels WHERE organization_id=? AND id='main'").first<{version:number}>();
          await configure(e,o,actor,{action:'check',id:'main',version:main?.version});
        }
        break;
      }
    case 'agent':
      {
        const active = z.boolean().parse(p.active);
        const ops = [q("UPDATE agents SET name=?2,instructions=?3,active=?4 WHERE organization_id=?1", name.parse(p.name), z.string().max(1000).parse(p.instructions), Number(active)), audit];
        if (!active) ops.push(q("UPDATE conversations SET version=version+1,mode='human' WHERE organization_id=?1 AND mode='ai' AND channel NOT IN (SELECT id FROM assignments WHERE organization_id=?1)"));
        await batch(e, ops);
        await notifyInbox(e,o);
        break;
      }
    case 'faq':
      {
        const question = z.string().trim().min(4).max(200).parse(p.question),
          key = words(question)[0];
        if (!key) return c.json({
          error: 'Inclua uma palavra relevante com quatro letras.'
        }, 400);
        await batch(e, [q("INSERT INTO knowledge_items(organization_id,id,source,question,answer,keywords) VALUES(?,?,'main',?,?,?) ON CONFLICT(organization_id,id) DO UPDATE SET question=excluded.question,answer=excluded.answer,keywords=excluded.keywords", p.id ? name.parse(p.id) : uuid(), question, body.parse(p.answer), key), audit]);
        break;
      }
    case 'remove':
      await batch(e, [q("DELETE FROM knowledge_items WHERE organization_id=? AND id=?", name.parse(p.id)), audit]);
      break;
    case 'preview':
      return c.json({
        answer: (await respond(e,o,body.parse(p.body),undefined,{profile:'main'})).reply || 'Transferir para atendimento humano.'
      });
    case 'read':{
      const id=name.parse(p.id)
      const result=await q("UPDATE conversations SET unread=0 WHERE organization_id=?1 AND id=?2 AND unread>0 AND ?3=(SELECT max(rowid) FROM messages WHERE organization_id=?1 AND conversation=?2 AND author='contact')",id,z.number().int().positive().parse(p.cursor)).run()
      if(result.meta.changes)await notifyInbox(e,o,id)
      return c.json({changed:!!result.meta.changes})
    }
    case 'resume':{
      const id=name.parse(p.id)
      const result=await batch(e,[q("UPDATE conversations SET transport=NULL,diagnostic=NULL,version=version+1,updated=unixepoch() WHERE organization_id=? AND id=? AND version=? AND transport IS NOT NULL AND EXISTS(SELECT 1 FROM channels c WHERE c.organization_id=conversations.organization_id AND c.id=conversations.channel AND c.enabled=1 AND c.send_blocked=0)",id,z.number().int().min(0).parse(p.version)),q("INSERT INTO audit_logs(organization_id,id,action,actor) SELECT ?,?,?,? WHERE changes()=1",uuid(),'resume:'+id,actor)])
      if(!result[0].meta.changes)throw new Fault('conflict')
      await notifyInbox(e,o,id)
      break
    }
    case 'mode':{
      const r=await takeover(e, o, name.parse(p.id), z.enum(['ai', 'human', 'closed']).parse(p.mode), actor);
      if(!r[0].meta.changes)throw new Fault('conflict')
      break;
    }
    case 'send':
      {
        const id = uuid(),
          v = name.parse(p.id);
        const result = await batch(e, [q("INSERT INTO messages(organization_id,id,conversation,body,author,status) SELECT ?,?,id,?,'human','pending' FROM conversations WHERE organization_id=? AND id=? AND mode='human' AND transport IS NULL AND owner=? AND EXISTS(SELECT 1 FROM channels c WHERE c.organization_id=conversations.organization_id AND c.id=conversations.channel AND c.enabled=1 AND c.send_blocked=0 AND (c.provider!='evolution' OR c.state='open')) AND last_in>unixepoch()-86400", id, body.parse(p.body), o, v, actor), q("INSERT INTO pending_jobs(organization_id,id,conversation,version,kind) SELECT ?,?,id,version,'human' FROM conversations WHERE organization_id=? AND id=? AND changes()=1", id, o, v), audit]);
        if (!result[0].meta.changes) return c.json({
          error: 'Assuma a conversa dentro da janela de 24 horas.'
        }, 409);
        await notifyInbox(e,o,v);
        await publish(e, o, id);
        break;
      }
    default:
      return c.notFound();
  }
  return c.json({
    ok: true
  });
});
export default {
  fetch: app.fetch,
  async queue(messages: MessageBatch<string>, e: Env) {
    for (const m of messages.messages) {
      if(m.body.startsWith('task:'))await work(e,m.body.slice(5)); else await consume(e, m.body);
      m.ack();
    }
  },
  async scheduled(_: ScheduledController, e: Env) {
    await reconcile(e);
    await recover(e);
  }
};
