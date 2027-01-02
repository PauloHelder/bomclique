import { z } from 'zod';
import { query, uuid, batch, type Env } from './core';
import { config, Fault, permits, selection, short, vault, hash, b64 } from './intelligence';
import { task, enqueue, type Task } from './knowledge';
export type EventTime = { start: number; end: number };
export interface CalendarProvider {
  freebusy(from: number, to: number): Promise<EventTime[]>;
  get(id: string): Promise<EventTime | null>;
  create(id: string, t: EventTime): Promise<void>;
  update(id: string, t: EventTime): Promise<void>;
  delete(id: string): Promise<void>;
}
export class FakeCalendar implements CalendarProvider {
  events = new Map<string, EventTime>();
  async freebusy(from: number, to: number) {
    return [...this.events.values()].filter((t) => t.start < to && t.end > from);
  }
  async get(id: string) {
    return this.events.get(id) ?? null;
  }
  async create(id: string, t: EventTime) {
    this.events.set(id, t);
  }
  async update(id: string, t: EventTime) {
    this.events.set(id, t);
  }
  async delete(id: string) {
    this.events.delete(id);
  }
}
const local = new Map<string, FakeCalendar>();
const root = 'https://www.googleapis.com/calendar/v3';
const iso = (n: number) => new Date(n * 1000).toISOString();
const seconds = (s: string) => Date.parse(s) / 1000;
const redirect = (e: Env) => e.BASE_URL + '/api/calendar/callback';
const request = async (url: string, init: RequestInit = {}) =>
  fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) });
async function token(e: Env, args: Record<string, string>) {
  if (!e.CALENDAR_ID || !e.CALENDAR_SECRET) throw new Fault('config');
  const r = await request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ ...args, client_id: e.CALENDAR_ID, client_secret: e.CALENDAR_SECRET }),
  });
  if (!r.ok) throw new Fault('provider');
  return z
    .object({ access_token: short.or(z.string().min(1)), refresh_token: z.string().optional() })
    .parse(await r.json());
}
export async function connect(e: Env, o: string, user: string) {
  if (e.MODE === 'local' || !e.CALENDAR_ID || !e.CALENDAR_SECRET) throw new Fault('config');
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
  const state = await vault(e, user, 'state', JSON.stringify([o, uuid()]));
  await query(e, o)(
    `INSERT INTO settings(organization_id,id,oauth,expires) VALUES(?,'main',?,unixepoch()+600)
 ON CONFLICT(organization_id,id) DO UPDATE SET oauth=excluded.oauth,expires=excluded.expires`,
    await vault(e, o, 'pkce', JSON.stringify([state, verifier])),
  ).run();
  const scopes = ['calendar.calendarlist.readonly', 'calendar.events', 'calendar.events.freebusy']
    .map((s) => 'https://www.googleapis.com/auth/' + s)
    .join(' ');
  return {
    url:
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: e.CALENDAR_ID,
        redirect_uri: redirect(e),
        response_type: 'code',
        access_type: 'offline',
        include_granted_scopes: 'true',
        prompt: 'consent',
        scope: scopes,
        state,
        code_challenge: await hash(verifier),
        code_challenge_method: 'S256',
      }),
  };
}
export async function callback(e: Env, user: string, state: string, code: string) {
  const [o] = z.tuple([short, short]).parse(JSON.parse(await vault(e, user, 'state', state, true)));
  const q = query(e, o);
  const row = await q(
    `SELECT oauth FROM settings WHERE organization_id=?1 AND id='main' AND expires>unixepoch() AND EXISTS(SELECT 1 FROM memberships WHERE organization_id=?1 AND id=?2 AND role IN ('owner','admin'))`,
    user,
  ).first<{ oauth: string }>();
  if (!row?.oauth) throw new Fault('permission');
  const [expected, verifier] = JSON.parse(await vault(e, o, 'pkce', row.oauth, true));
  if (
    expected !== state ||
    !(await q('UPDATE settings SET oauth=NULL WHERE organization_id=? AND oauth=?', row.oauth).run()).meta
      .changes
  )
    throw new Fault('permission');
  const r = await token(e, {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirect(e),
  });
  if (!r.refresh_token) throw new Fault('config');
  await q(
    "UPDATE settings SET calendar_secret=?2,calendar_owner=?3 WHERE organization_id=?1 AND id='main'",
    await vault(e, o, 'calendar', r.refresh_token),
    user,
  ).run();
}
export async function disconnect(e: Env, o: string) {
  const c = await config(e, o);
  if (c.calendar_secret) {
    const value = await vault(e, o, 'calendar', c.calendar_secret, true);
    const res = await request('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      body: new URLSearchParams({ token: value }),
    });
    if (!res.ok && res.status !== 400) throw new Fault('provider');
  }
  await query(
    e,
    o,
  )(
    "UPDATE settings SET calendar_secret=NULL,calendar_owner=NULL,oauth=NULL WHERE organization_id=? AND id='main'",
  ).run();
}
async function googleToken(e: Env, o: string) {
  const c = await config(e, o);
  if (!c.calendar_secret) throw new Fault('config');
  return (
    await token(e, {
      grant_type: 'refresh_token',
      refresh_token: await vault(e, o, 'calendar', c.calendar_secret, true),
    })
  ).access_token;
}
export async function calendars(e: Env, o: string) {
  if (e.MODE === 'local') return [{ id: 'fake', summary: 'Simulador local' }];
  const res = await request(root + '/users/me/calendarList?minAccessRole=writer', {
    headers: { Authorization: 'Bearer ' + (await googleToken(e, o)) },
  });
  if (!res.ok) throw new Fault('provider');
  return z
    .object({ items: z.array(z.object({ id: z.string(), summary: z.string() })) })
    .parse(await res.json()).items;
}
class Google implements CalendarProvider {
  constructor(
    private key: string,
    private calendar: string,
  ) {}
  async call(path: string, method: string, body?: unknown) {
    const r = await request(root + path, {
      method,
      headers: { Authorization: 'Bearer ' + this.key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (
      !r.ok &&
      !(method === 'DELETE' && [404, 410].includes(r.status)) &&
      !(method === 'GET' && r.status === 404)
    )
      throw new Fault('provider');
    return r;
  }
  async freebusy(from: number, to: number) {
    const r = await this.call('/freeBusy', 'POST', {
      timeMin: iso(from),
      timeMax: iso(to),
      items: [{ id: this.calendar }],
    });
    const data = z
      .object({
        calendars: z.record(
          z.string(),
          z.object({
            busy: z.array(
              z.object({ start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }) }),
            ),
            errors: z.array(z.unknown()).max(0).optional(),
          }),
        ),
      })
      .parse(await r.json());
    return data.calendars[this.calendar].busy.map((t) => ({ start: seconds(t.start), end: seconds(t.end) }));
  }
  path(id = '') {
    return (
      '/calendars/' + encodeURIComponent(this.calendar) + '/events' + (id ? '/' + encodeURIComponent(id) : '')
    );
  }
  async get(id: string) {
    const r = await this.call(this.path(id), 'GET');
    if (!r.ok) return null;
    const d = z
      .object({
        status: z.string(),
        start: z.object({ dateTime: z.string() }).optional(),
        end: z.object({ dateTime: z.string() }).optional(),
      })
      .parse(await r.json());
    return d.status === 'cancelled'
      ? null
      : { start: seconds(d.start!.dateTime), end: seconds(d.end!.dateTime) };
  }
  body(t: EventTime) {
    return { summary: 'Reserva BomClique', start: { dateTime: iso(t.start) }, end: { dateTime: iso(t.end) } };
  }
  async create(id: string, t: EventTime) {
    await this.call(this.path(), 'POST', { id, ...this.body(t) });
  }
  async update(id: string, t: EventTime) {
    await this.call(this.path(id), 'PATCH', this.body(t));
  }
  async delete(id: string) {
    await this.call(this.path(id), 'DELETE');
  }
}
async function calendar(e: Env, o: string, id: string): Promise<CalendarProvider> {
  if (e.MODE !== 'local') return new Google(await googleToken(e, o), id);
  const k = o + ':' + id;
  if (!local.has(k)) local.set(k, new FakeCalendar());
  return local.get(k)!;
}
export const rules = z
  .object({
    services: selection,
    days: z.array(z.number().int().min(0).max(6)).min(1),
    open: z.number().int().min(0).max(23),
    close: z.number().int().min(1).max(24),
    pause: z.number().int().min(-1).max(23).default(-1),
    holidays: z.array(z.iso.date()).max(100).default([]),
    lead: z.number().int().min(0).max(10080).default(60),
    buffer: z.number().int().multipleOf(15).min(0).max(60).default(0),
  })
  .refine((r) => r.close > r.open);
export type Resource = { id: string; name: string; rules: string; calendar: string; version: number };
export const eligible = (r: Resource, service: string) =>
  permits(rules.parse(JSON.parse(r.rules)).services, service);
export type Appointment = EventTime & {
  conversation?: string | null;
  retired_calendars: string;
  id: string;
  contact: string;
  resource: string;
  service: string;
  status: string;
  version: number;
  calendar: string;
  sync: string;
};
export const now = () => Math.floor(Date.now() / 1000);
export function stamp(n: number) {
  return iso(n + 3600)
    .slice(0, 16)
    .replace('T', ' ');
}
export function parseTime(s: string) {
  return seconds(s.replace(' ', 'T') + ':00+01:00');
}
export async function availability(
  e: Env,
  o: string,
  r: Resource,
  duration: number,
  from: number,
  provider?: CalendarProvider,
  exact = false,
  filter: { date?: string; period?: 'morning' | 'afternoon'; skip?: Set<number> } = {},
) {
  const rule = rules.parse(JSON.parse(r.rules)),
    buffer = rule.buffer * 60;
  const start = Math.ceil(Math.max(from, now() + rule.lead * 60) / 900) * 900;
  if (!duration || !Number.isFinite(start) || start > now() + 86400 * 180 || (exact && start !== from))
    return [];
  const end = exact
    ? start + 900
    : Math.min(
        start + 86400 * 10,
        now() + 86400 * 180,
        filter.date ? parseTime(filter.date + ' 00:00') + 86400 : Infinity,
      );
  if (start >= end) return [];
  const slots = (
    await query(e, o)(
      'SELECT slot FROM slots WHERE organization_id=? AND resource=? AND slot BETWEEN ? AND ?',
      r.id,
      start - buffer,
      end + duration * 60 + buffer,
    ).all<{ slot: number }>()
  ).results;
  const occupied = new Set(slots.map((x) => x.slot));
  const external = provider ?? (r.calendar ? await calendar(e, o, r.calendar) : null);
  const busy = (await external?.freebusy(start - buffer, end + duration * 60 + buffer)) ?? [];
  const times: number[] = [];
  for (let t = start; t < end && times.length < 5; t += 900) {
    const localHour = new Date((t + 3600) * 1000).getUTCHours();
    if (
      filter.skip?.has(t) ||
      (filter.period === 'morning' && localHour >= 12) ||
      (filter.period === 'afternoon' && localHour < 12)
    )
      continue;
    const a = t - buffer,
      b = t + duration * 60 + buffer;
    const localDate = new Date((a + 3600) * 1000),
      hour = localDate.getUTCHours() + localDate.getUTCMinutes() / 60;
    if (
      !rule.days.includes(localDate.getUTCDay()) ||
      rule.holidays.includes(stamp(a).slice(0, 10)) ||
      hour < rule.open ||
      hour + (b - a) / 3600 > rule.close
    )
      continue;
    if (rule.pause >= 0 && hour < rule.pause + 1 && hour + (b - a) / 3600 > rule.pause) continue;
    if (busy.some((x) => x.start < b && x.end > a)) continue;
    let free = true;
    for (let i = a; i < b; i += 900) if (occupied.has(i)) free = false;
    if (free) times.push(t);
  }
  return times;
}
export type Booking = {
  id: string;
  service: string;
  resource: string;
  contact: string;
  start: number;
  version: number;
  conversation?: string;
  expectedServiceVersion?: number;
  cancel?: boolean;
};
export async function bookingOps(e: Env, o: string, b: Booking, provider?: CalendarProvider) {
  const q = query(e, o),
    v = b.version + 1;
  const prior = await q(
    "SELECT * FROM appointments WHERE organization_id=? AND id=? AND contact=? AND version=? AND status='reserved'",
    b.id,
    b.contact,
    b.version,
  ).first<Appointment>();
  if (
    (b.version && (!prior || prior.service !== b.service || (b.cancel && prior.resource !== b.resource))) ||
    (b.cancel && !prior)
  )
    throw new Fault('conflict');
  const r = await q('SELECT * FROM resources WHERE organization_id=? AND id=?', b.resource).first<Resource>();
  const s = await q(
    'SELECT duration,active,version FROM services WHERE organization_id=? AND id=?',
    b.service,
  ).first<{ duration: number; active: number; version: number }>();
  if (!r || !s || (prior && prior.resource === r.id && prior.calendar !== r.calendar))
    throw new Fault('invalid');
  if (b.conversation && prior && prior.conversation !== b.conversation) throw new Fault('permission');
  if (b.expectedServiceVersion !== undefined && b.expectedServiceVersion !== s.version)
    throw new Fault('conflict');
  if (!b.cancel && !eligible(r, b.service)) throw new Fault('permission');
  if (!b.cancel && (!s.active || !(await availability(e, o, r, s.duration, b.start, provider, true)).length))
    throw new Fault('busy');
  const end = b.start + s.duration * 60,
    buffer = rules.parse(JSON.parse(r.rules)).buffer * 60;
  const retired = new Set<string>(JSON.parse(prior?.retired_calendars ?? '[]'));
  if (prior?.calendar) retired.add(prior.calendar);
  retired.delete(r.calendar);
  const sync = r.calendar || retired.size ? 'pending' : 'local',
    tid = sync === 'pending' ? uuid() : '';
  const ops = [
    q(
      `INSERT INTO booking_checks(organization_id,id,valid) SELECT ?1,?2,
 EXISTS(SELECT 1 FROM resources WHERE organization_id=?1 AND id=?3 AND version=?4)
 AND EXISTS(SELECT 1 FROM services WHERE organization_id=?1 AND id=?5 AND version=?6)
 AND (?7=0 OR EXISTS(SELECT 1 FROM appointments WHERE organization_id=?1 AND id=?8 AND version=?7 AND contact=?9 AND status='reserved'))`,
      uuid(),
      r.id,
      r.version,
      b.service,
      s.version,
      b.version,
      b.id,
      b.contact,
    ),
  ];
  if (prior) {
    ops.push(
      q('DELETE FROM slots WHERE organization_id=? AND appointment=?', b.id),
      q(
        'UPDATE appointments SET start=?2,end=?3,status=?4,sync=?5,resource=?8,calendar=?9,retired_calendars=?10,version=version+1 WHERE organization_id=?1 AND id=?6 AND version=?7',
        b.cancel ? prior.start : b.start,
        b.cancel ? prior.end : end,
        b.cancel ? 'cancelled' : 'reserved',
        sync,
        b.id,
        b.version,
        r.id,
        r.calendar,
        JSON.stringify([...retired]),
      ),
    );
  } else
    ops.push(
      q(
        "INSERT INTO appointments(organization_id,id,resource,service,contact,start,end,status,sync,calendar) VALUES(?,?,?,?,?,?,?,'reserved',?,?)",
        b.id,
        b.resource,
        b.service,
        b.contact,
        b.start,
        end,
        sync,
        r.calendar,
      ),
    );
  if (!b.cancel)
    for (let t = b.start - buffer; t < end + buffer; t += 900)
      ops.push(
        q(
          'INSERT INTO slots(organization_id,id,resource,slot,appointment) VALUES(?,?,?,?,?)',
          uuid(),
          b.resource,
          t,
          b.id,
        ),
      );
  // The slot, calendar task and CRM change commit or roll back together.
  if (!prior)
    ops.push(
      q(
        `UPDATE appointments SET conversation=(SELECT min(id) FROM conversations WHERE organization_id=?1 AND contact=?2 AND (?3 IS NULL OR id=?3) HAVING count(*)=1)
     WHERE organization_id=?1 AND id=?4`,
        b.contact,
        b.conversation ?? null,
        b.id,
      ),
    );
  ops.push(
    q(
      `INSERT INTO leads(organization_id,id,stage,summary,memory,turns,appointment,booking_stage)
     SELECT organization_id,conversation,?2,'','{}',0,id,?2 FROM appointments
     WHERE organization_id=?1 AND id=?3 AND conversation IS NOT NULL
     ON CONFLICT(organization_id,id) DO UPDATE SET appointment=excluded.appointment,
       booking_stage=excluded.booking_stage,updated=unixepoch(),
       stage=CASE WHEN leads.stage IN ('Venda confirmada','Proposta','Aguardando confirmação') THEN leads.stage ELSE excluded.stage END`,
      b.cancel ? 'Cancelado' : 'Agendado',
      b.id,
    ),
  );
  if (tid) ops.push(task(e, o, tid, 'calendar', b.id, v));
  ops.push(
    q(
      'INSERT INTO audit_logs(organization_id,id,action) VALUES(?,?,?)',
      uuid(),
      'booking:' + b.id + ':' + v + ':' + (b.cancel ? 'cancel' : 'reserve'),
    ),
  );
  return { ops, tid };
}
export async function syncCalendar(e: Env, t: Task, provider?: CalendarProvider) {
  const o = t.organization_id,
    q = query(e, o);
  const current = () =>
    q(
      'SELECT * FROM appointments WHERE organization_id=? AND id=? AND version=?',
      t.target,
      t.version,
    ).first<Appointment>();
  const b = await current();
  if (!b) return true;

  // The same client-generated booking UUID can occur in different tenants.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([o, b.id])));
  const id = 'bc' + Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
  const same = (event: EventTime | null) =>
    b.status === 'cancelled' ? !event : event?.start === b.start && event.end === b.end;
  if (b.calendar) {
    const cal = provider ?? (await calendar(e, o, b.calendar));
    const found = await cal.get(id);
    if (!same(found) && (await current())) {
      try {
        if (b.status === 'cancelled') await cal.delete(id);
        else if (found) await cal.update(id, b);
        else await cal.create(id, b);
      } catch {
        if (!same(await cal.get(id))) throw new Fault('provider');
      }
    }
    if (!same(await cal.get(id))) throw new Fault('provider');
  }
  // Only remove this organisation's event after the new booking is in place.
  // Carry unfinished cleanups into the next version if a task is superseded.
  for (const previous of JSON.parse(b.retired_calendars) as string[]) {
    if (previous === b.calendar || !(await current())) continue;
    const old = await calendar(e, o, previous);
    if (await old.get(id)) {
      if (!(await current())) return true;
      await old.delete(id);
      if (await old.get(id)) throw new Fault('provider');
    }
  }
  await q(
    "UPDATE appointments SET retired_calendars='[]',sync=?2 WHERE organization_id=?1 AND id=?3 AND version=?4",
    !b.calendar ? 'local' : e.MODE === 'local' ? 'simulated' : 'synced',
    b.id,
    b.version,
  ).run();
  return true;
}
