import { expect, test, vi } from 'vitest';
import { InboxHub, notifyInbox } from '../src/server/live';
import { acceptChange } from '../src/web/live';
import type { Env } from '../src/server/core';
import { sendFailure } from '../src/server/providers';

test('deduplicação independente por conversa e descarte de versões antigas', () => {
  const seen = new Map<string, number>();
  const accept = (conversation: string, version: number) => acceptChange(seen, { conversation, version });
  expect([
    accept('a', 3),
    accept('b', 1),
    accept('a', 3),
    accept('a', 2),
    accept('b', 2),
    accept('a', 4),
  ]).toEqual([true, true, false, false, true, true]);
  expect(accept('a', NaN)).toBe(false);
  expect(accept('a', 5)).toBe(true);
});
test('131030 prevalece sobre um sinal transitório', () => {
  expect(sendFailure(400, { error: { is_transient: true, code: 131030 } }).category).toBe('permanent');
});
const socket = (session: string, org = 'a', expires = Date.now() + 50000) => ({
  deserializeAttachment: () => ({ session, org, expires }),
  close: vi.fn(),
  send: vi.fn(),
});
function hub(sockets: ReturnType<typeof socket>[], all: () => Promise<unknown>) {
  const state = { getWebSockets: () => sockets } as unknown as DurableObjectState;
  const env = { DB: { prepare: () => ({ bind: () => ({ all }) }) } } as unknown as Env;
  return new InboxHub(state, env);
}
const push = () =>
  new Request('https://hub/update', {
    method: 'POST',
    headers: { 'x-org': 'a' },
    body: JSON.stringify({ conversation: 'c', version: 7, body: 'privado', token: 'secret' }),
  });
test('hibernação conserva autorização por sessão e recusa expiração, remoção e outra organização', async () => {
  const active = socket('active'),
    expired = socket('bad', 'a', 1),
    other = socket('active', 'b'),
    removed = socket('revoked');
  await hub([active, expired, other, removed], async () => ({ results: [{ id: 'active' }] })).fetch(push());
  expect(active.send).toHaveBeenCalledWith(JSON.stringify({ conversation: 'c', version: 7 }));
  for (const peer of [expired, other, removed]) {
    expect(peer.send).not.toHaveBeenCalled();
    expect(peer.close).toHaveBeenCalledWith(4001, 'session');
  }
});
test('quota D1 esgotada fecha a sessão sem expor eventos', async () => {
  const peer = socket('x');
  const response = await hub([peer], async () => {
    throw Error('quota');
  }).fetch(push());
  expect(response.status).toBe(503);
  expect(peer.send).not.toHaveBeenCalled();
  expect(peer.close).toHaveBeenCalledWith(1013, 'retry');
});
test('quota DO esgotada não repete a mutação confirmada', async () => {
  const fetch = vi.fn(async () => {
    throw Error('quota');
  });
  const e = { HUB: { get: () => ({ fetch }), idFromName: () => 1 } } as unknown as Env;
  await expect(notifyInbox(e, 'org')).resolves.toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});
