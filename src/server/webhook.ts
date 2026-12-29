import { z } from 'zod';
import { receive, delivery, type Env } from './core';
const id = z.string().min(1).max(256);
const value = z.object({
  metadata: z.object({
    phone_number_id: id
  }),
  contacts: z.array(z.object({
    wa_id: id,
    profile: z.object({
      name: id
    }).optional()
  })).optional(),
  messages: z.array(z.object({
    from: id,
    id,
    timestamp: z.coerce.number().int().positive(),
    type: id,
    text: z.object({
      body: z.string().max(4096)
    }).optional()
  })).optional(),
  statuses: z.array(z.object({
    id,
    status: id
  })).optional()
});
const event = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(z.object({
    changes: z.array(z.object({
      field: id,
      value: z.unknown()
    }))
  }))
});
export async function webhook(e: Env, r: Request) {
  const sig = r.headers.get('x-hub-signature-256') || '';
  if (!e.META_SECRET || !/^sha256=[0-9a-f]{64}$/.test(sig)) return 403;
  const raw = await r.arrayBuffer();
  if (raw.byteLength > 512000) return 413;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(e.META_SECRET), {
    name: 'HMAC',
    hash: 'SHA-256'
  }, false, ['verify']);
  if (!(await crypto.subtle.verify('HMAC', key, Uint8Array.from(sig.slice(7).match(/../g)!, h => parseInt(h, 16)), raw))) return 403;
  const payload = event.parse(JSON.parse(new TextDecoder().decode(raw)));
  for (const entry of payload.entry) for (const change of entry.changes) {
    if (change.field !== 'messages') continue;
    const v = value.parse(change.value),
      phone = v.metadata.phone_number_id;
    if (e.MODE !== 'local' && phone !== e.TEST_PHONE_ID) continue;
    for (const m of v.messages ?? []) await receive(e, phone, m.id, m.from, v.contacts?.find(x => x.wa_id === m.from)?.profile?.name ?? m.from, m.type === 'text' ? m.text?.body ?? null : null, m.timestamp);
    for (const s of v.statuses ?? []) await delivery(e, phone, s.id, s.status);
  }
  return 200;
}
