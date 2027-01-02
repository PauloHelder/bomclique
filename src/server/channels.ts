import { platformAdmin } from './servers';
import { z } from 'zod';
import { authorized, batch, query, receive, uuid, type Channel, type Env } from './core';
import { agent } from './engine';
import { Fault, vault } from './intelligence';
import { AccessDenied, EvolutionWhatsAppProvider, providerFor } from './providers';

export async function channels(e: Env, o: string, user = '') {
  const q = query(e, o);
  const rows = await q(`SELECT c.id,c.name,c.provider,c.phone,c.server_id,c.instance,
    (SELECT s.origin FROM evolution_servers s JOIN evolution_access a ON a.server=s.id WHERE s.id=c.server_id AND a.organization_id=c.organization_id) origin,
    c.number,c.enabled,c.send_blocked,c.state,c.checked,c.connected,
    c.last_event,c.last_delivery,c.received,c.error,c.version,coalesce(a.profile,'main') profile,
    coalesce(json_extract(p.config,'$.name'),g.name) agent
    FROM channels c LEFT JOIN assignments a ON a.organization_id=c.organization_id AND a.id=c.id
    LEFT JOIN profiles p ON p.organization_id=a.organization_id AND p.id=a.profile
    LEFT JOIN agents g ON g.organization_id=c.organization_id WHERE c.organization_id=? ORDER BY c.created,c.id`).all();
  const profiles = await q(`SELECT id,name,active FROM agents WHERE organization_id=?1 UNION ALL
    SELECT id,json_extract(config,'$.name'),json_extract(config,'$.active') FROM profiles WHERE organization_id=?1`).all();
  return {
    rows: rows.results.map((row) =>
      e.MODE === 'local' && row.id === 'main' ? { ...row, provider: 'fake' } : row,
    ),
    profiles: profiles.results,
    servers: (
      await q(`SELECT s.id,s.name,s.origin FROM evolution_servers s JOIN evolution_access a ON a.server=s.id
      WHERE a.organization_id=? AND s.status='approved' ORDER BY s.name`).all()
    ).results,
    platformAdmin: platformAdmin(e, user),
    createServers: e.EVOLUTION_CREATE_KEY
      ? rows.results
          .filter((r) => r.provider === 'evolution' && r.origin === e.EVOLUTION_URL)
          .map((r) => r.id)
      : [],
  };
}

const identifier = z.string().trim().min(1).max(80);
const config = z.object({
  name: identifier,
  number: z
    .string()
    .trim()
    .regex(/^\+?\d{6,15}$|^$/)
    .default(''),
  key: z.string().trim().max(2048).default(''),
  profile: identifier,
  consent: z.literal(true),
});
export async function configure(e: Env, o: string, actor: string, input: unknown) {
  const q = query(e, o);
  const { action, id, version } = z
    .object({
      action: z.enum([
        'add',
        'edit',
        'disable',
        'enable',
        'check',
        'inspect',
        'subscribe',
        'unblock',
        'connect',
        'create',
        'simulate',
      ]),
      id: identifier.optional(),
      version: z.number().int().optional(),
    })
    .parse(input);
  const audit = q(
    'INSERT INTO audit_logs(organization_id,id,action,actor) VALUES(?,?,?,?)',
    uuid(),
    'channel:' + action,
    actor,
  );
  const old = id
    ? await q('SELECT * FROM channels WHERE organization_id=? AND id=?', id).first<Channel>()
    : null;
  if (action !== 'add' && (!old || old.version !== version)) throw new Fault('conflict');
  if (action === 'add' || action === 'edit') {
    const p = config.parse(input);
    if (action === 'add' && id) throw new Fault('invalid');
    const route = z
      .object({ provider: z.enum(['meta', 'evolution', 'fake']), external: z.string().min(1).max(100) })
      .parse(input);
    const provider = old?.provider ?? route.provider;
    const requested = z.object({ server: z.string().min(1).optional() }).parse(input).server;
    if (requested && (provider !== 'evolution' || (old && old.server_id !== requested)))
      throw new Fault('invalid');
    const server = old?.server_id ?? requested ?? null;
    const instance =
      provider === 'evolution'
        ? z
            .string()
            .max(80)
            .regex(/^[\w-]+$/)
            .parse(route.external)
        : null;
    let origin = old?.origin ?? null;
    if (!old && provider === 'evolution') {
      if (!server) throw new Fault('permission');
      const approved = await q(
        `SELECT s.origin FROM evolution_servers s JOIN evolution_access a ON a.server=s.id
          WHERE a.organization_id=? AND s.id=? AND s.status='approved'`,
        server,
      ).first<{ origin: string }>();
      if (!approved) throw new Fault('permission');
      origin = approved.origin;
    }
    const phone =
      old?.phone ??
      (instance
        ? 'evo:' + (server ? server + ':' : '') + instance
        : provider === 'fake'
          ? 'fake-' + uuid()
          : z.string().regex(/^\d+$/).parse(route.external));
    const main = phone === e.TEST_PHONE_ID && o === e.TEST_ORG && provider === 'meta';
    const channel = old?.id ?? (main ? 'main' : uuid());
    if (old && (old.instance ?? old.phone) !== route.external) throw new Fault('invalid');
    if (old && route.provider !== old.provider && !(e.MODE === 'local' && old.id === 'main'))
      throw new Fault('invalid');
    if (
      !(await authorized(
        e,
        old ?? { id: channel, phone, provider, organization_id: o, origin, server_id: server },
      ))
    )
      throw new Fault('permission');
    if (p.profile !== 'main' && !(await agent(e, o, channel, p.profile)).a.active) throw new Fault('invalid');
    if (!old && (await q('SELECT 1 FROM channels WHERE organization_id=? AND phone=?', phone).first()))
      throw new Fault('conflict');
    const credential =
      channel === 'main' || provider === 'fake'
        ? null
        : p.key
          ? await vault(e, o, 'wa:' + channel, p.key)
          : old?.credential;
    if (!credential && channel !== 'main' && provider !== 'fake') throw new Fault('config');
    if (main && !e.META_TOKEN) throw new Fault('config');
    const hook =
      provider === 'evolution'
        ? (old?.hook ?? (await vault(e, o, 'hook:' + channel, uuid() + uuid())))
        : null;
    await batch(e, [
      old
        ? q(
            "UPDATE channels SET name=?2,number=?3,state=CASE WHEN credential IS NOT ?4 THEN 'unchecked' ELSE state END,credential=?4,version=version+1 WHERE organization_id=?1 AND id=?5 AND version=?6",
            p.name,
            p.number,
            credential ?? null,
            channel,
            version,
          )
        : q(
            'INSERT INTO channels(organization_id,id,name,number,provider,phone,origin,credential,hook,server_id,instance) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
            channel,
            p.name,
            p.number,
            provider,
            phone,
            origin,
            credential ?? null,
            hook,
            server,
            instance,
          ),
      q('INSERT INTO booking_checks(organization_id,id,valid) VALUES(?,?,changes()=1)', uuid()),
      p.profile === 'main'
        ? q('DELETE FROM assignments WHERE organization_id=? AND id=?', channel)
        : q(
            'INSERT INTO assignments(organization_id,id,profile) VALUES(?,?,?) ON CONFLICT(organization_id,id) DO UPDATE SET profile=excluded.profile',
            channel,
            p.profile,
          ),
      audit,
    ]);
    return { id: channel };
  }
  if (!old) throw new Fault('conflict');
  if (action === 'unblock') {
    if (
      !old.enabled ||
      !old.send_blocked ||
      !(await authorized(e, old)) ||
      !z.object({ confirm: z.literal(true) }).safeParse(input).success
    )
      throw new Fault('permission');
    const result = await batch(e, [
      q(
        "UPDATE channels SET send_blocked=0,error=NULL,state='unchecked',version=version+1 WHERE organization_id=? AND id=? AND version=? AND enabled=1 AND send_blocked=1",
        id,
        version,
      ),
      audit,
    ]);
    if (!result[0].meta.changes) throw new Fault('conflict');
    return {};
  }
  if (action === 'disable' || action === 'enable') {
    if (
      action === 'enable' &&
      (!(await authorized(e, old)) || !z.object({ confirm: z.literal(true) }).safeParse(input).success)
    )
      throw new Fault('permission');
    const res = await batch(e, [
      q(
        "UPDATE channels SET enabled=?2,state='unchecked',error=CASE WHEN send_blocked=1 THEN error ELSE NULL END,version=version+1 WHERE organization_id=?1 AND id=?3 AND version=?4",
        Number(action === 'enable'),
        id,
        version,
      ),
      audit,
    ]);
    if (!res[0].meta.changes) throw new Fault('conflict');
    return {};
  }
  if (
    action === 'simulate' &&
    e.MODE === 'local' &&
    old.enabled &&
    (old.id === 'main' || old.provider === 'fake')
  ) {
    await receive(
      e,
      old.phone,
      uuid(),
      'wa-demo',
      'Amélia Costa',
      z.object({ body: z.string().trim().min(1).max(4000) }).parse(input).body,
      Math.floor(Date.now() / 1000),
    );
    return {};
  }
  const api = await providerFor(e, old);
  await audit.run();
  try {
    if (action === 'check') {
      const state = await api.connection();
      await q(
        "UPDATE channels SET checked=unixepoch(),state=?2,connected=CASE WHEN ?2='open' THEN unixepoch() ELSE connected END,error=CASE WHEN enabled=1 AND send_blocked=0 THEN NULL ELSE error END WHERE organization_id=?1 AND id=?3 AND version=?4",
        state,
        id,
        version,
      ).run();
      return { state };
    }
    if (!(api instanceof EvolutionWhatsAppProvider) || !old.enabled) throw new Fault('permission');
    if (action === 'inspect') return { webhook: await api.webhookState(old.id) };
    if (action === 'subscribe' && old.hook)
      return { webhook: await api.subscribe(old.id, await vault(e, o, 'hook:' + old.id, old.hook, true)) };
    else if (action === 'create') await api.create();
    else if (action === 'connect') {
      if ((await api.connection()) === 'open') throw new Fault('conflict');
      const qr = await api.connect();
      await q("UPDATE channels SET state='qr' WHERE organization_id=? AND id=? AND state!='open'", id).run();
      return { qr };
    } else throw new Fault('invalid');
    return {};
  } catch (err) {
    if (err instanceof Fault && err.code === 'conflict') throw err;
    const auth = err instanceof Fault && err.code === 'permission';
    await q(
      "UPDATE channels SET checked=unixepoch(),state='error',error=CASE WHEN send_blocked=1 THEN error ELSE ?2 END,send_blocked=CASE WHEN ?3 THEN 1 ELSE send_blocked END WHERE organization_id=?1 AND id=?4 AND version=?5 AND enabled=1",
      err instanceof AccessDenied ? err.diagnostic : auth ? 'auth' : 'provider',
      Number(auth),
      id,
      version,
    ).run();
    throw new Fault(auth ? 'permission' : 'provider');
  }
}
