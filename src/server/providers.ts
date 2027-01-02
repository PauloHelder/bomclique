import { Fault, vault } from './intelligence';
import { httpsOrigin, resolvePublic } from './servers';
import { serverGrant, authorized, uuid, type Channel, type Env } from './core';
import { z } from 'zod';
export type SendFailure = {
  category: 'permanent' | 'transient' | 'unknown';
  httpStatus: number | null;
  metaCode: number | null;
  metaSubcode: number | null;
};
const numericCode = z.number().int().min(0).max(99999999).optional().catch(undefined);
export function sendFailure(httpStatus: number | null, body?: unknown): SendFailure {
  const error = z
    .object({
      error: z.object({
        code: numericCode,
        error_subcode: numericCode,
        is_transient: z.literal(true).optional().catch(undefined),
      }),
    })
    .safeParse(body).data?.error;
  const metaCode = error?.code ?? null;
  const metaSubcode = error?.error_subcode ?? null;
  // Only an explicit rejection can safely be retried after a POST.
  let category: SendFailure['category'] = 'unknown';
  if (httpStatus && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408) {
    const temporary =
      httpStatus === 429 ||
      error?.is_transient ||
      [4, 17, 32, 613, 80007, 130429, 131056].includes(metaCode ?? -1);
    category =
      temporary &&
      ![401, 403].includes(httpStatus) &&
      metaCode !== 190 &&
      metaCode !== 131030 &&
      metaCode !== 131031
        ? 'transient'
        : 'permanent';
  }
  return { category, httpStatus, metaCode, metaSubcode };
}
export class AccessDenied extends Fault {
  constructor(public diagnostic: string) {
    super('permission');
  }
}
export type State = 'open' | 'close' | 'connecting' | 'qr' | 'error';
export type Notice =
  | { kind: 'text'; id: string; from: string; name: string; body: string | null; time: number }
  | { kind: 'delivery'; id: string; status: string; code?: number }
  | { kind: 'state'; state: State };
export interface WhatsAppProvider {
  connection(): Promise<State>;
  events(data: unknown): Notice[];
  send(phone: string, to: string, text: string): Promise<string | SendFailure>;
}
export class FakeWhatsAppProvider implements WhatsAppProvider {
  async connection(): Promise<State> {
    return 'open';
  }
  events(data: unknown) {
    return metaEvents(data);
  }
  async send() {
    return 'fake-' + uuid();
  }
}
export class MetaWhatsAppProvider implements WhatsAppProvider {
  constructor(private e: Env) {}
  events(data: unknown) {
    return metaEvents(data);
  }
  async connection(): Promise<State> {
    const { META_TOKEN, TEST_PHONE_ID, GRAPH_VERSION } = this.e;
    if (!META_TOKEN || !TEST_PHONE_ID) throw new Fault('config');
    const r = await fetch(
      'https://graph.facebook.com/' + GRAPH_VERSION + '/' + TEST_PHONE_ID + '?fields=id',
      {
        headers: { Authorization: 'Bearer ' + META_TOKEN },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!r.ok) {
      const failure = sendFailure(r.status, await r.json().catch(() => null));
      if (failure.metaCode === 190 || failure.metaCode === 131031)
        throw new AccessDenied(String(failure.metaCode));
      throw new Fault(r.status === 401 || r.status === 403 ? 'permission' : 'provider');
    }
    return z.object({ id }).parse(await r.json()).id === TEST_PHONE_ID ? 'open' : 'error';
  }
  async send(phone: string, to: string, text: string): Promise<string | SendFailure> {
    if (!this.e.META_TOKEN || !phone || phone !== this.e.TEST_PHONE_ID) {
      return { category: 'permanent', httpStatus: null, metaCode: null, metaSubcode: null };
    }
    const res = await fetch(
      'https://graph.facebook.com/' + this.e.GRAPH_VERSION + '/' + phone + '/messages',
      {
        method: 'POST',
        redirect: 'manual',
        headers: {
          Authorization: 'Bearer ' + this.e.META_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to,
          type: 'text',
          text: {
            body: text,
          },
        }),
        signal: AbortSignal.timeout(10000),
      },
    ).catch(() => null);
    if (!res) return sendFailure(null);
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) return sendFailure(res.status, body);
    const value = z
      .object({ messages: z.array(z.object({ id: z.string().trim().min(1) })).min(1) })
      .safeParse(body);
    return value.success ? value.data.messages[0].id : sendFailure(res.status, body);
  }
}

const id = z.string().min(1).max(256);
export const metaValue = z.object({
  metadata: z.object({
    phone_number_id: id,
  }),
  contacts: z
    .array(
      z.object({
        wa_id: id,
        profile: z
          .object({
            name: id,
          })
          .optional(),
      }),
    )
    .optional(),
  messages: z
    .array(
      z.object({
        from: id,
        id,
        timestamp: z.coerce.number().int().positive(),
        type: id,
        text: z
          .object({
            body: z.string().max(4096),
          })
          .optional(),
      }),
    )
    .optional(),
  statuses: z
    .array(
      z.object({
        id,
        status: id,
        errors: z.array(z.object({ code: numericCode })).optional(),
      }),
    )
    .optional(),
});
export const metaEvent = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: id,
          value: z.unknown(),
        }),
      ),
    }),
  ),
});

function metaEvents(data: unknown): Notice[] {
  const v = metaValue.parse(data);
  return [
    ...(v.messages ?? []).map((m) => ({
      kind: 'text' as const,
      id: m.id,
      from: m.from,
      time: m.timestamp,
      name: v.contacts?.find((x) => x.wa_id === m.from)?.profile?.name ?? m.from,
      body: m.type === 'text' ? (m.text?.body ?? null) : null,
    })),
    ...(v.statuses ?? []).map((s) => ({
      kind: 'delivery' as const,
      id: s.id,
      status: s.status,
      code: s.errors?.[0]?.code,
    })),
  ];
}

const session = z.enum(['open', 'close', 'connecting']);
const statuses: Record<string, string> = {
  SERVER_ACK: 'sent',
  DELIVERY_ACK: 'delivered',
  READ: 'read',
  ERROR: 'failed',
};
const jid = z.string().regex(/^\d{6,15}@s\.whatsapp\.net$/);
export function evolutionOrigin(e: Env) {
  return httpsOrigin(e.EVOLUTION_URL || '');
}
export class EvolutionWhatsAppProvider implements WhatsAppProvider {
  constructor(
    private e: Env,
    private instance: string,
    private key: string,
    private channel?: Channel,
  ) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(instance)) throw new Fault('invalid');
  }
  private async request(path: string, body?: object, key = this.key) {
    if (!key) throw new Fault('config');
    const c = this.channel;
    let origin: string;
    if (c?.server_id) {
      origin = httpsOrigin(c.origin || '');
      const grant = await serverGrant(this.e, c);
      if (grant?.status === 'approved') {
        // The deployed Worker also rejects private DNS targets at connection time.
        // Local emulation does not guarantee this protection against rebinding.
        if (this.e.MODE === 'local') throw new Fault('config');
        const addresses = await resolvePublic(origin);
        if (addresses !== grant.addresses) throw new Fault('config');
        const current = await serverGrant(this.e, c);
        if (current?.status !== 'approved' || current.addresses !== addresses) throw new Fault('permission');
      } else if (grant?.status !== 'legacy' || !(await authorized(this.e, c))) throw new Fault('permission');
    } else origin = evolutionOrigin(this.e);
    const r = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, ok: r.ok, data: await r.json().catch(() => undefined) };
  }
  private async checked(path: string, body?: object, key?: string) {
    const r = await this.request(path, body, key);
    if (r.status === 404) throw new Fault('instanceMissing');
    if (!r.ok) throw new Fault([401, 403].includes(r.status) ? 'permission' : 'provider');
    return r.data;
  }
  async create() {
    if (!this.e.EVOLUTION_CREATE_KEY || (this.channel && this.channel.origin !== this.e.EVOLUTION_URL))
      throw new Fault('config');
    await this.checked(
      '/instance/create',
      {
        instanceName: this.instance,
        integration: 'WHATSAPP-BAILEYS',
        token: this.key,
        qrcode: false,
        groupsIgnore: true,
        syncFullHistory: false,
      },
      this.e.EVOLUTION_CREATE_KEY,
    );
  }
  async connect() {
    const data = await this.checked('/instance/connect/' + this.instance);
    return z
      .object({
        base64: z
          .string()
          .max(180000)
          .regex(/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/),
      })
      .parse(data).base64;
  }
  private destination(channel: string) {
    return this.e.BASE_URL + '/api/evolution/' + channel;
  }
  async webhookState(channel: string): Promise<'free' | 'bomclique' | 'occupied' | 'unknown'> {
    if (!this.e.BASE_URL.startsWith('https://')) return 'unknown';
    try {
      let result = await this.request('/webhook/find/' + this.instance);
      if (result.status === 404) throw new Fault('instanceMissing');
      if (result.status !== 200) return 'unknown';
      // Evolution 2.3.7 also returns JSON null for an instance missing from its monitor.
      if (result.data === null) {
        await this.connection();
        // Recheck after the round trip so a newly configured target wins.
        result = await this.request('/webhook/find/' + this.instance);
        if (result.status === 404) throw new Fault('instanceMissing');
        if (result.status !== 200) return 'unknown';
        if (result.data === null) return 'free';
      }
      const record = z.object({ url: z.string().min(1), enabled: z.boolean() }).safeParse(result.data);
      if (!record.success) return 'unknown';
      return record.data.url === this.destination(channel) ? 'bomclique' : 'occupied';
    } catch (err) {
      if (err instanceof Fault && err.code === 'instanceMissing') throw err;
      return 'unknown';
    }
  }
  async subscribe(channel: string, secret: string) {
    const status = await this.webhookState(channel);
    if (status !== 'free' && status !== 'bomclique') return status;
    await this.checked('/webhook/set/' + this.instance, {
      webhook: {
        enabled: true,
        url: this.destination(channel),
        headers: { 'x-bomclique-secret': secret },
        byEvents: false,
        base64: false,
        events: ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE'],
      },
    });
    return 'bomclique' as const;
  }
  async connection(): Promise<State> {
    const data = await this.checked('/instance/connectionState/' + this.instance);
    return z
      .object({ instance: z.object({ instanceName: z.literal(this.instance), state: session }) })
      .parse(data).instance.state;
  }
  async send(_phone: string, to: string, text: string) {
    if (!/^\d{6,15}$/.test(to)) return sendFailure(400);
    try {
      const r = await this.request('/message/sendText/' + this.instance, { number: to, text });
      if (!r.ok) return sendFailure(r.status);
      return z.object({ key: z.object({ id }) }).safeParse(r.data).data?.key.id ?? sendFailure(null);
    } catch {
      return sendFailure(null);
    }
  }
  events(raw: unknown): Notice[] {
    const { event, data } = z
      .object({ instance: z.literal(this.instance), event: id, data: z.unknown() })
      .parse(raw);
    switch (event.toUpperCase().replaceAll('.', '_')) {
      case 'CONNECTION_UPDATE':
        return [{ kind: 'state', state: z.object({ state: session }).parse(data).state }];
      case 'MESSAGES_UPDATE': {
        const v = z
          .object({ keyId: id, fromMe: z.literal(true), remoteJid: jid, status: id })
          .safeParse(data).data;
        return v && Object.hasOwn(statuses, v.status)
          ? [{ kind: 'delivery', id: v.keyId, status: statuses[v.status] }]
          : [];
      }
      case 'MESSAGES_UPSERT': {
        const m = z
          .object({
            key: z.object({ remoteJid: jid, fromMe: z.literal(false), id }),
            messageTimestamp: z.number().int().positive(),
            pushName: id.nullish(),
            message: z.object({
              conversation: z.string().optional(),
              extendedTextMessage: z.object({ text: z.string() }).optional(),
            }),
          })
          .safeParse(data).data;
        const body = m?.message.conversation ?? m?.message.extendedTextMessage?.text;
        const now = Math.floor(Date.now() / 1000);
        if (
          !m ||
          !body?.trim() ||
          body.length > 4096 ||
          m.messageTimestamp < now - 86400 ||
          m.messageTimestamp > now + 120
        )
          return [];
        const from = m.key.remoteJid.split('@')[0];
        return [
          { kind: 'text', id: m.key.id, from, name: m.pushName ?? from, body, time: m.messageTimestamp },
        ];
      }
      default:
        return [];
    }
  }
}
export async function providerFor(e: Env, c: Channel): Promise<WhatsAppProvider> {
  if (!(await authorized(e, c))) throw new Fault('permission');
  if (c.provider === 'fake' || (e.MODE === 'local' && c.id === 'main')) return new FakeWhatsAppProvider();
  if (c.id === 'main') return new MetaWhatsAppProvider(e);
  if (!c.credential) throw new Fault('config');
  const key = await vault(e, c.organization_id, 'wa:' + c.id, c.credential, true);
  return c.provider === 'evolution'
    ? new EvolutionWhatsAppProvider(e, c.instance ?? c.phone.slice(4), key, c)
    : new MetaWhatsAppProvider({ ...e, META_TOKEN: key, TEST_PHONE_ID: c.phone });
}
