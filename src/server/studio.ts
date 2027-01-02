import { z } from 'zod';
import { query, batch, uuid, type Env } from './core';
import { profile, config, Chat, short, Fault, vault, chatModel, embedModel } from './intelligence';
import { agent, respond } from './engine';
import { search, saveDocument, enqueue } from './knowledge';
import { bookingOps, calendars, connect, disconnect, parseTime, rules } from './calendar';
const read = z.enum([
  'profiles',
  'documents',
  'services',
  'pipeline',
  'agenda',
  'integrations',
  'diagnostics',
  'context',
]);
export async function overview(e: Env, o: string, section: string, id?: string) {
  const q = query(e, o);
  const rows = async (sql: string, ...args: unknown[]) => (await q(sql, ...args).all()).results;
  const services = () => rows('SELECT * FROM services WHERE organization_id=? ORDER BY name LIMIT 50');
  const resources = () => rows('SELECT * FROM resources WHERE organization_id=? ORDER BY name LIMIT 50');
  const profiles = async () =>
    (
      await q('SELECT id,config FROM profiles WHERE organization_id=? ORDER BY created LIMIT 40').all<{
        id: string;
        config: string;
      }>()
    ).results.map((x) => ({ id: x.id, ...profile.parse(JSON.parse(x.config)) }));
  const meter = () =>
    q("SELECT calls,tokens,dimensions FROM meter WHERE organization_id=? AND id=date('now')").first();
  switch (read.parse(section)) {
    case 'profiles':
      return {
        profiles: await profiles(),
        services: await services(),
        resources: await resources(),
        categories: await rows(
          "SELECT DISTINCT category id,category name FROM documents WHERE organization_id=? AND visibility='agents' ORDER BY category",
        ),
        channels: await rows(
          'SELECT c.id,c.name,a.profile FROM channels c LEFT JOIN assignments a ON a.organization_id=c.organization_id AND c.id=a.id WHERE c.organization_id=? AND c.archived_at IS NULL',
        ),
      };
    case 'documents':
      return {
        profiles: await profiles(),
        documents: await rows(
          "SELECT id,title,category,version,state,visibility,updated,length(content) size FROM documents WHERE organization_id=? AND visibility!='deleted' ORDER BY updated DESC LIMIT 50",
        ),
      };
    case 'services':
      return { services: await services() };
    case 'pipeline':
      return {
        leads: await rows(
          `SELECT l.id,l.stage,l.summary,l.booking_stage,b.start,b.status,s.name item,r.name professional,t.name FROM leads l LEFT JOIN appointments b ON b.organization_id=l.organization_id AND b.id=l.appointment LEFT JOIN services s ON s.organization_id=b.organization_id AND s.id=b.service LEFT JOIN resources r ON r.organization_id=b.organization_id AND r.id=b.resource JOIN conversations c ON c.organization_id=l.organization_id AND c.id=l.id JOIN contacts t ON t.organization_id=c.organization_id AND t.id=c.contact WHERE l.organization_id=? ORDER BY l.updated DESC LIMIT 100`,
        ),
        offers: await rows(
          `SELECT f.*,t.name customer,r.status payment FROM offers f JOIN conversations c ON c.organization_id=f.organization_id AND c.id=f.conversation JOIN contacts t ON t.organization_id=c.organization_id AND t.id=c.contact LEFT JOIN orders r ON r.organization_id=f.organization_id AND r.offer=f.id WHERE f.organization_id=? ORDER BY f.created DESC LIMIT 100`,
        ),
      };
    case 'agenda':
      return {
        services: await services(),
        contacts: await rows(
          'SELECT id,name FROM contacts WHERE organization_id=? ORDER BY created DESC LIMIT 100',
        ),
        resources: await resources(),
        appointments: await rows(
          'SELECT a.*,t.name customer,s.name item,r.name professional FROM appointments a JOIN contacts t ON t.organization_id=a.organization_id AND t.id=a.contact JOIN services s ON s.organization_id=a.organization_id AND s.id=a.service JOIN resources r ON r.organization_id=a.organization_id AND r.id=a.resource WHERE a.organization_id=? ORDER BY start DESC LIMIT 150',
        ),
      };
    case 'integrations': {
      const c = await config(e, o);
      return {
        provider: c.provider,
        budget: c.budget,
        model: c.provider === 'workers' ? chatModel : 'gpt-5-mini',
        embedding: embedModel,
        key: !!c.secret,
        google: !!c.calendar_secret,
        local: e.MODE === 'local',
        meter: await meter(),
      };
    }
    case 'diagnostics':
      return {
        meter: await meter(),
        operations: await q(
          "SELECT queue_reads,queries,upserts FROM operations WHERE organization_id=? AND day=date('now')",
        ).first(),
        vectors: await q("SELECT count(*) n FROM chunks WHERE organization_id=? AND state='ready'").first(),
        tasks: await rows(
          'SELECT kind,state,count(*) n FROM tasks WHERE organization_id=? GROUP BY kind,state',
        ),
        jobs: await rows(
          `SELECT j.id,j.phase,j.state,j.tries,j.changed,j.reason,r.reason handoff,r.tool,r.agent FROM pending_jobs j LEFT JOIN runs r ON r.organization_id=j.organization_id AND r.id=j.id WHERE j.organization_id=? ORDER BY j.created DESC LIMIT 30`,
        ),
      };
    case 'context': {
      const v = short.parse(id);
      return {
        lead: await q('SELECT stage,summary FROM leads WHERE organization_id=? AND id=?', v).first(),
        runs: await rows(
          'SELECT agent,tool,sources,reason FROM runs WHERE organization_id=? AND conversation=? ORDER BY created DESC LIMIT 3',
          v,
        ),
        sales: await rows(
          'SELECT item,total,status FROM offers WHERE organization_id=? AND conversation=? ORDER BY created DESC LIMIT 4',
          v,
        ),
        appointments: await rows(
          'SELECT a.start,a.status,a.sync FROM appointments a JOIN conversations c ON c.organization_id=a.organization_id AND c.contact=a.contact AND c.id=a.conversation WHERE a.organization_id=? AND c.id=? ORDER BY start DESC LIMIT 5',
          v,
        ),
      };
    }
  }
}
const entity = z.object({ id: short.optional(), name: short });
const service = entity.extend({
  description: z.string().max(500),
  price: z.number().int().min(0).max(10000000000),
  duration: z.number().int().min(0).max(240).multipleOf(15),
  conditions: z.string().max(500),
  active: z.boolean(),
});
export async function mutate(e: Env, o: string, user: string, raw: unknown) {
  const p = z.object({ op: short }).passthrough().parse(raw),
    q = query(e, o);
  const audit = q(
    'INSERT INTO audit_logs(organization_id,id,action,actor) VALUES(?,?,?,?)',
    uuid(),
    'studio:' + p.op,
    user,
  );
  const fence = q("UPDATE conversations SET version=version+1 WHERE organization_id=? AND mode='ai'");
  async function validateSelection(table: 'services' | 'resources', ids: string[] | '*', bookable = false) {
    if (ids === '*' || !ids.length) return;
    const found = await q(
      'SELECT count(*) n FROM ' +
        table +
        ' WHERE organization_id=? AND id IN (SELECT value FROM json_each(?))' +
        (bookable ? ' AND duration>0' : ''),
      JSON.stringify(ids),
    ).first<{ n: number }>();
    if (found?.n !== ids.length) throw new Fault('permission');
  }
  switch (p.op) {
    case 'profile': {
      const data = profile.parse(p.id ? p : { services: [], resources: [], bases: [], ...p }),
        id = z.uuid().optional().parse(p.id) || uuid();
      if (p.id) {
        const prev = await q('SELECT config FROM profiles WHERE organization_id=? AND id=?', id).first<{
          config: string;
        }>();
        if (!prev) throw new Fault('permission');
        const old = profile.parse(JSON.parse(prev.config));
        if (p.services === undefined) data.services = old.services;
        if (p.resources === undefined) data.resources = old.resources;
        if (p.bases === undefined) data.bases = old.bases;
      }
      await validateSelection('services', data.services);
      await validateSelection('resources', data.resources);
      if (id === 'main') throw new Fault('invalid');
      await batch(e, [
        q(
          `INSERT INTO profiles(organization_id,id,config) VALUES(?,?,?) ON CONFLICT(organization_id,id) DO UPDATE SET config=excluded.config,revision=revision+1`,
          id,
          JSON.stringify(data),
        ),
        q(
          "UPDATE conversations SET version=version+1 WHERE organization_id=?1 AND mode='ai' AND channel IN (SELECT id FROM assignments WHERE organization_id=?1 AND profile=?2)",
          id,
        ),
        audit,
      ]);
      return { id };
    }
    case 'assign': {
      const { channel, id } = z.object({ channel: short, id: short }).parse(p);
      if (
        !(await q(
          'SELECT 1 FROM channels WHERE organization_id=? AND id=? AND archived_at IS NULL',
          channel,
        ).first())
      )
        throw new Fault('permission');
      if (id !== 'main' && !(await agent(e, o, channel, id)).a.active) throw new Fault('invalid');
      await batch(e, [
        id === 'main'
          ? q('DELETE FROM assignments WHERE organization_id=? AND id=?', channel)
          : q(
              'INSERT INTO assignments(organization_id,id,profile) VALUES(?,?,?) ON CONFLICT(organization_id,id) DO UPDATE SET profile=excluded.profile',
              channel,
              id,
            ),
        q('UPDATE channels SET version=version+1 WHERE organization_id=? AND id=?', channel),
        audit,
      ]);
      break;
    }
    case 'preview':
      return respond(e, o, z.string().trim().min(1).max(1000).parse(p.input), undefined, {
        profile: short.parse(p.profile),
        memory: p.memory,
        turns: z.number().int().nonnegative().optional().parse(p.turns),
      });
    case 'search':
      return {
        sources: await search(
          e,
          o,
          (await agent(e, o, 'main', short.parse(p.profile))).a.bases,
          z.string().trim().min(1).max(500).parse(p.input),
        ),
      };
    case 'document':
      return saveDocument(e, o, p);
    case 'read':
      return await q(
        "SELECT * FROM documents WHERE organization_id=? AND id=? AND visibility!='deleted'",
        short.parse(p.id),
      ).first();
    case 'service': {
      const s = service.parse(p),
        id = s.id || uuid();
      if (s.id && !(await q('SELECT id FROM services WHERE organization_id=? AND id=?', id).first()))
        throw new Fault('permission');
      await batch(e, [
        q(
          `INSERT INTO services(organization_id,id,name,description,price,duration,conditions,active) VALUES(?,?,?,?,?,?,?,?)
 ON CONFLICT(organization_id,id) DO UPDATE SET name=excluded.name,description=excluded.description,price=excluded.price,duration=excluded.duration,conditions=excluded.conditions,active=excluded.active,version=version+1`,
          id,
          s.name,
          s.description,
          s.price,
          s.duration,
          s.conditions,
          Number(s.active),
        ),
        audit,
      ]);
      return { id };
    }
    case 'stage': {
      const stage = z
        .enum([
          'Novo',
          'Qualificado',
          'Proposta',
          'Aguardando confirmação',
          'Perdido',
          'Agendamento em curso',
          'Agendado',
          'Atendido',
          'Cancelado',
          'Não compareceu',
        ])
        .parse(p.stage);
      const outcome = ['Atendido', 'Não compareceu', 'Agendado', 'Cancelado'].includes(stage);
      const updated = await batch(e, [
        q(
          "UPDATE leads SET stage=CASE WHEN stage='Venda confirmada' THEN stage ELSE ?2 END,booking_stage=CASE WHEN ?4 THEN ?2 ELSE booking_stage END,updated=unixepoch() WHERE organization_id=?1 AND id=?3 AND ((?4=0 AND stage!='Venda confirmada') OR (?4=1 AND EXISTS(SELECT 1 FROM appointments a WHERE a.organization_id=?1 AND a.id=leads.appointment AND a.status=CASE WHEN ?2='Cancelado' THEN 'cancelled' ELSE 'reserved' END)))",
          stage,
          short.parse(p.id),
          Number(outcome),
        ),
        audit,
      ]);
      if (!updated[0].meta.changes) throw new Fault('conflict');
      break;
    }
    case 'resource': {
      const r = entity.extend({ rules, calendar: z.string().max(300) }).parse(p),
        id = r.id || uuid();
      if (r.id) {
        const old = await q('SELECT rules FROM resources WHERE organization_id=? AND id=?', id).first<{
          rules: string;
        }>();
        if (!old) throw new Fault('permission');
        if (!(p.rules as Record<string, unknown>).services)
          r.rules.services = rules.parse(JSON.parse(old.rules)).services;
      }
      if (!r.id && (p.rules as Record<string, unknown>).services === undefined) r.rules.services = [];
      await validateSelection('services', r.rules.services, true);
      if (r.calendar && !(await calendars(e, o)).some((c) => c.id === r.calendar))
        throw new Fault('permission');
      const result = await batch(e, [
        q(
          `INSERT INTO resources(organization_id,id,name,rules,calendar) VALUES(?,?,?,?,?)
 ON CONFLICT(organization_id,id) DO UPDATE SET name=excluded.name,rules=excluded.rules,calendar=excluded.calendar,version=version+1
 WHERE resources.calendar=excluded.calendar OR NOT EXISTS(SELECT 1 FROM appointments WHERE organization_id=resources.organization_id AND resource=resources.id AND status='reserved')`,
          id,
          r.name,
          JSON.stringify(r.rules),
          r.calendar,
        ),
        audit,
      ]);
      if (!result[0].meta.changes) throw new Fault('conflict');
      return { id };
    }
    case 'booking': {
      const b = z
        .object({
          id: z.uuid(),
          service: short,
          resource: short,
          contact: short,
          when: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/),
          version: z.number().int().nonnegative(),
          cancel: z.boolean().optional(),
        })
        .parse(p);
      const { ops, tid } = await bookingOps(e, o, { ...b, start: parseTime(b.when) });
      try {
        await batch(e, [...ops, audit]);
      } catch {
        throw new Fault('conflict');
      }
      if (tid) await enqueue(e, tid);
      break;
    }
    case 'sync': {
      const row = await q(
        "UPDATE tasks SET tries=0,due=unixepoch(),state='pending' WHERE organization_id=? AND target=? AND kind='calendar' AND state='failed' AND version=? RETURNING id",
        short.parse(p.id),
        z.number().int().parse(p.version),
      ).first<{ id: string }>();
      if (row) await enqueue(e, row.id);
      break;
    }
    case 'configure': {
      const a = z
        .object({
          provider: z.enum(['workers', 'openai']),
          budget: z.coerce
            .number()
            .int()
            .min(1)
            .max(Number(e.DAILY_AI || 40)),
          key: z.string().min(15).max(500).optional(),
          revoke: z.boolean().optional(),
        })
        .parse(p);
      const secret = a.revoke
        ? null
        : a.key
          ? await vault(e, o, 'openai', a.key)
          : (await config(e, o)).secret;
      if (a.provider === 'openai' && !secret) throw new Fault('config');
      await batch(e, [
        q(
          "INSERT INTO settings(organization_id,id,provider,budget,secret) VALUES(?,'main',?,?,?) ON CONFLICT(organization_id,id) DO UPDATE SET provider=excluded.provider,budget=excluded.budget,secret=excluded.secret",
          a.provider,
          a.budget,
          secret,
        ),
        fence,
        audit,
      ]);
      break;
    }
    case 'probe': {
      if (e.MODE === 'local') return { status: 'Simulador local · sem chamada externa' };
      const result = await new Chat(e, o).generate(
        'Quais são os serviços?',
        profile.parse({ name: 'Teste', tools: ['list_services'] }),
      );
      if (result.tool !== 'list_services') throw new Fault('invalid');
      return { status: 'Resposta estruturada em português validada' };
    }
    case 'connect':
      return connect(e, o, user);
    case 'calendars':
      return { items: await calendars(e, o) };
    case 'disconnect':
      await disconnect(e, o);
      await audit.run();
      break;
    default:
      throw new Fault('invalid');
  }
  return { ok: true };
}
