import { z } from 'zod';
import { authorized, receive, delivery, type Env, type Channel, query } from './core';
import { vault } from './intelligence';
import {
  metaEvent,
  metaValue,
  MetaWhatsAppProvider,
  EvolutionWhatsAppProvider,
  type Notice,
} from './providers';
export async function webhook(e: Env, r: Request) {
  const sig = r.headers.get('x-hub-signature-256') || '';
  if (!e.META_SECRET || !/^sha256=[0-9a-f]{64}$/.test(sig)) return 403;
  const raw = await r.arrayBuffer();
  if (raw.byteLength > 512000) return 413;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(e.META_SECRET),
    {
      name: 'HMAC',
      hash: 'SHA-256',
    },
    false,
    ['verify'],
  );
  if (
    !(await crypto.subtle.verify(
      'HMAC',
      key,
      Uint8Array.from(sig.slice(7).match(/../g)!, (h) => parseInt(h, 16)),
      raw,
    ))
  )
    return 403;
  const payload = metaEvent.parse(JSON.parse(new TextDecoder().decode(raw)));
  for (const entry of payload.entry)
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const v = metaValue.parse(change.value),
        phone = v.metadata.phone_number_id;
      if (!/^\d+$/.test(phone) && !(e.MODE === 'local' && phone.startsWith('fake'))) continue;
      await dispatch(e, phone, new MetaWhatsAppProvider(e).events(v));
    }
  return 200;
}

async function dispatch(e: Env, phone: string, events: Notice[]) {
  for (const m of events) {
    if (m.kind === 'text') await receive(e, phone, m.id, m.from, m.name, m.body, m.time);
    if (m.kind === 'delivery') await delivery(e, phone, m.id, m.status, m.code);
  }
}
export async function evolutionWebhook(e: Env, r: Request, id: string) {
  const secret = r.headers.get('x-bomclique-secret');
  if (!secret || !z.string().uuid().safeParse(id).success) return 403;
  const c = await e.DB.prepare("SELECT * FROM channels WHERE id=? AND provider='evolution'")
    .bind(id)
    .first<Channel>();
  if (!c?.hook || !(await authorized(e, c))) return 403;
  const expected = await vault(e, c.organization_id, 'hook:' + c.id, c.hook, true);
  const enc = new TextEncoder(),
    a = enc.encode(expected),
    b = enc.encode(secret);
  if (a.length !== b.length || a.reduce((d, v, i) => d | (v ^ b[i]), 0) !== 0) return 403;
  const raw = await r.arrayBuffer();
  if (raw.byteLength > 512000) return 413;
  const payload = JSON.parse(new TextDecoder().decode(raw));
  if (payload?.instance !== (c.instance ?? c.phone.slice(4))) return 403;
  // Record an authenticated binding before dispatch. A rotated secret must not route stale events.
  const bound = await query(e, c.organization_id)(
    "UPDATE channels SET webhook_link='linked' WHERE organization_id=? AND id=? AND phone=? AND hook=? AND archived_at IS NULL",
    c.id,
    c.phone,
    c.hook,
  ).run();
  if (!bound.meta.changes) return 403;
  const events = new EvolutionWhatsAppProvider(e, c.instance ?? c.phone.slice(4), '').events(payload);
  for (const m of events) {
    if (m.kind !== 'state') continue;
    await query(e, c.organization_id)(
      "UPDATE channels SET state=?2,last_event=unixepoch(), connected=CASE WHEN ?2='open' THEN unixepoch() ELSE connected END WHERE organization_id=?1 AND id=?3 AND enabled=1 AND state<>?2",
      m.state,
      c.id,
    ).run();
  }
  await dispatch(e, c.phone, events);
  return 200;
}
