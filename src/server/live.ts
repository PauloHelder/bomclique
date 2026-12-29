import type { Env } from './core';
type Member = { session: string; org: string; expires: number };
export type Invalidation = { conversation: string; version: number };
export class InboxHub {
  constructor(
    private ctx: DurableObjectState,
    private env: Env,
  ) {}
  async fetch(request: Request) {
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const member: Member = {
        org: request.headers.get('x-org')!,
        session: request.headers.get('x-session')!,
        expires: Number(request.headers.get('x-expires')),
      };
      if (!member.org || !member.session || !(member.expires > Date.now()))
        return new Response(null, { status: 403 });
      const [client, socket] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(socket);
      socket.serializeAttachment(member);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const org = request.headers.get('x-org')!;
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return new Response(null, { status: 204 });
    const { conversation, version } = await request.json<Invalidation>();
    const payload = JSON.stringify({ conversation, version });
    // Never retain cookies or bearer tokens. Check logout and removal before each fan-out.
    const sessions = new Set<string>();
    const clients = sockets.map((ws) => ({ ws, a: ws.deserializeAttachment() as Member }));
    for (const { a } of clients) if (a.org === org && a.expires > Date.now()) sessions.add(a.session);
    const valid = new Set<string>();
    try {
      if (sessions.size) {
        const result = await this.env.DB.prepare(
          `SELECT s.id FROM session s JOIN memberships m ON m.id=s.userId
 WHERE m.organization_id=? AND s.expiresAt>? AND s.id IN (SELECT value FROM json_each(?))`,
        )
          .bind(org, Date.now(), JSON.stringify([...sessions]))
          .all<{ id: string }>();
        for (const row of result.results) valid.add(row.id);
      }
    } catch {
      for (const { ws } of clients) ws.close(1013, 'retry');
      return new Response(null, { status: 503 });
    }
    for (const { ws, a } of clients) {
      try {
        if (a.org !== org || a.expires <= Date.now() || !valid.has(a.session)) ws.close(4001, 'session');
        else ws.send(payload);
      } catch {
        /* peer left */
      }
    }
    return new Response(null, { status: 204 });
  }
  webSocketMessage(socket: WebSocket) {
    socket.close(1008, 'read only');
  }
  webSocketClose(socket: WebSocket) {
    socket.close(1000, 'closed');
  }
  webSocketError(socket: WebSocket) {
    socket.close(1011, 'retry');
  }
}

export async function notifyInbox(e: Env, org: string, conversation?: string, message?: string) {
  if (!e.HUB) return;
  try {
    const change =
      conversation || message
        ? await e.DB.prepare(
            'SELECT id conversation,revision version FROM conversations WHERE organization_id=?1 AND id=COALESCE(?2,(SELECT conversation FROM messages WHERE organization_id=?1 AND id=?3))',
          )
            .bind(org, conversation ?? null, message ?? null)
            .first<Invalidation>()
        : { conversation: '', version: 0 };
    if (!change) return;
    await e.HUB.get(e.HUB.idFromName(org)).fetch('https://hub/update', {
      method: 'POST',
      headers: { 'x-org': org },
      body: JSON.stringify(change),
    });
  } catch {
    /* D1 is authoritative. Notification failure must never trigger a second send. */
  }
}
