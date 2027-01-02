import { z } from 'zod';
import { batch, query, uuid, type Env } from './core';
import { Fault } from './intelligence';

export const platformAdmin = (e: Env, user: string) =>
  !!user &&
  (e.PLATFORM_ADMIN_IDS || '')
    .split(',')
    .map((x) => x.trim())
    .includes(user);

export function httpsOrigin(origin: string) {
  if (
    origin.length > 261 ||
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(origin) ||
    /\.(local|internal|localhost|lan|home|arpa|onion)$/.test(origin) ||
    new URL(origin).origin !== origin
  )
    throw new Fault('config');
  return origin;
}

function publicAddress(address: string, type: number) {
  if (type === 28) {
    if (!z.ipv6().safeParse(address).success) return false;
    const ip = new URL('https://[' + address + ']/').hostname.slice(1, -1);
    // Global unicast only. Exclude transition, documentation and special-use blocks.
    return (
      /^[23][0-9a-f]{3}:/.test(ip) &&
      !/^(2002:|2001:(:|[0-9a-f]{1,2}:|1[0-9a-f]{2}:|db8:)|3ff[0-f]:)/.test(ip)
    );
  }
  if (!z.ipv4().safeParse(address).success) return false;
  const [a, b, c] = address.split('.').map(Number);
  return !(
    [0, 10, 127].includes(a) ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

// Only the resolver receives the hostname. Never attach instance credentials here.
export async function resolvePublic(origin: string) {
  const host = new URL(httpsOrigin(origin)).hostname;
  const groups = await Promise.all(
    [1, 28].map(async (type) => {
      const res = await fetch('https://cloudflare-dns.com/dns-query?name=' + host + '&type=' + type, {
        headers: { Accept: 'application/dns-json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
        cache: 'no-store',
      });
      if (!res.ok) throw new Fault('provider');
      const data = z
        .object({
          Status: z.literal(0),
          TC: z.literal(false).optional(),
          Answer: z.array(z.object({ type: z.number(), data: z.string() })).default([]),
        })
        .parse(await res.json());
      return data.Answer.filter((x) => x.type !== 5).map((x) => {
        if (x.type !== type || !publicAddress(x.data, type)) throw new Fault('config');
        return x.data;
      });
    }),
  );
  const addresses = [...new Set(groups.flat())].sort();
  if (!addresses.length) throw new Fault('config');
  return JSON.stringify(addresses);
}

export async function listServers(e: Env, o: string, user: string) {
  const admin = platformAdmin(e, user);
  const rows = admin
    ? await e.DB.prepare(
        `SELECT s.id,s.name,s.origin,s.version,s.status,
    (SELECT count(*) FROM channels WHERE server_id=s.id) used,
    (SELECT json_group_array(organization_id) FROM evolution_access WHERE server=s.id) grants
    FROM evolution_servers s ORDER BY name`,
      ).all()
    : await query(
        e,
        o,
      )(
        `SELECT s.id,s.name,s.origin,s.status FROM evolution_servers s JOIN evolution_access a ON a.server=s.id WHERE a.organization_id=? ORDER BY name`,
      ).all();
  const organizations = admin
    ? (await e.DB.prepare('SELECT id,name FROM organizations ORDER BY name').all()).results
    : [];
  return {
    admin,
    servers: rows.results.map((r) => ({ ...r, grants: admin ? JSON.parse(String(r.grants)) : undefined })),
    organizations,
  };
}

export async function manageServer(e: Env, o: string, user: string, input: unknown) {
  if (!platformAdmin(e, user)) throw new Fault('permission');
  const p = z
    .object({
      action: z.enum(['add', 'edit', 'approve', 'disable', 'delete']),
      id: z.string().optional(),
      version: z.number().int().optional(),
    })
    .parse(input);
  const add = p.action === 'add',
    id = add ? uuid() : z.string().min(1).parse(p.id);
  const old = add
    ? null
    : await e.DB.prepare('SELECT origin,version,status FROM evolution_servers WHERE id=?')
        .bind(id)
        .first<{ origin: string; version: number; status: string }>();
  if (!add && (!old || old.version !== p.version)) throw new Fault('conflict');
  const q = query(e, o),
    db = e.DB;
  const ops: D1PreparedStatement[] = [];
  if (add || p.action === 'edit') {
    const config = z
      .object({
        name: z.string().trim().min(1).max(80),
        origin: z.string().trim(),
        grants: z.array(z.string().min(1)).max(60),
      })
      .parse(input);
    const origin = httpsOrigin(config.origin.toLowerCase().replace(/\/$/, ''));
    if (await db.prepare('SELECT 1 FROM evolution_servers WHERE origin=? AND id<>?').bind(origin, id).first())
      throw new Fault('conflict');
    if (
      old &&
      old.origin !== origin &&
      (await db.prepare('SELECT 1 FROM channels WHERE server_id=?').bind(id).first())
    )
      throw new Fault('conflict');
    ops.push(
      add
        ? db
            .prepare('INSERT INTO evolution_servers(id,name,origin) VALUES(?,?,?)')
            .bind(id, config.name, origin)
        : db
            .prepare(
              "UPDATE evolution_servers SET name=?,origin=?,status='pending',addresses=NULL,version=version+1 WHERE id=? AND version=?",
            )
            .bind(config.name, origin, id, p.version),
    );
    ops.push(q('INSERT INTO booking_checks(organization_id,id,valid) VALUES(?,?,changes()=1)', uuid()));
    ops.push(db.prepare('DELETE FROM evolution_access WHERE server=?').bind(id));
    for (const org of new Set(config.grants))
      ops.push(db.prepare('INSERT INTO evolution_access(server,organization_id) VALUES(?,?)').bind(id, org));
  } else {
    if (!old) throw new Fault('conflict');
    if (p.action === 'delete') {
      if (await db.prepare('SELECT 1 FROM channels WHERE server_id=?').bind(id).first())
        throw new Fault('conflict');
      ops.push(db.prepare('DELETE FROM evolution_servers WHERE id=? AND version=?').bind(id, p.version));
    } else {
      const approve = p.action === 'approve';
      const addresses = approve ? await resolvePublic(old.origin) : null;
      ops.push(
        db
          .prepare(
            'UPDATE evolution_servers SET status=?,addresses=?,version=version+1 WHERE id=? AND version=?',
          )
          .bind(approve ? 'approved' : 'disabled', addresses, id, p.version),
      );
    }
    ops.push(q('INSERT INTO booking_checks(organization_id,id,valid) VALUES(?,?,changes()=1)', uuid()));
  }
  ops.push(
    q(
      'INSERT INTO audit_logs(organization_id,id,action,actor) VALUES(?,?,?,?)',
      uuid(),
      'evolution:' + p.action + ':' + id,
      user,
    ),
  );
  await batch(e, ops);
  return { id };
}
