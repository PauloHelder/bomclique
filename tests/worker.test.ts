import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
const base = process.env.SPRINT_SANDBOX === '1' ? 'http://localhost:8789' : 'http://localhost:8787';
function browser() {
  let cookie = '';
  return async <T = unknown>(path: string, input?: object, status = 200) => {
    const res = await fetch(base + '/api/' + path, {
      method: input ? 'POST' : 'GET',
      headers: {
        cookie,
        origin: base,
        'content-type': 'application/json',
      },
      body: input ? JSON.stringify(input) : undefined,
    });
    const fresh = res.headers.getSetCookie().find((v) => v.includes('session_token'));
    if (fresh) cookie = fresh.split(';')[0];
    if (status === 200) expect(res.ok, path).toBe(true);
    else expect(res.status, path).toBe(status);
    return (await res.json()) as T;
  };
}
test.skipIf(process.env.WORKER_TEST !== '1')(
  'Wrangler local • sessão, isolamento, fila e atendimento',
  async () => {
    const a = browser(),
      b = browser();
    const account = () => ({
      name: 'Demo',
      email: randomUUID() + '@example.test',
      password: randomUUID(),
    });
    const user = account();
    expect((await a<{ local: boolean }>('config')).local).toBe(true);
    await a('orgs', undefined, 401);
    await a('auth/sign-up/email', user);
    await a('auth/sign-out', {});
    await a('orgs', undefined, 401);
    await a('auth/sign-in/email', user);
    const other = account();
    await b('auth/sign-up/email', other);
    const { id } = await a<{ id: string }>('orgs', {
      name: 'Teste local',
    });
    const path = 'o/' + id + '/';
    await b(path + 'dashboard', undefined, 403);
    await b(path + 'studio?section=profiles', undefined, 403);
    await b(path + 'studio', { op: 'configure', budget: 20, provider: 'workers' }, 403);
    await a(path + 'studio', {
      op: 'document',
      title: 'Manual',
      category: 'FAQ',
      content: 'Ortodontia por 45000 Kz',
    });
    await expect
      .poll(
        async () =>
          (await a<{ documents: { state: string }[] }>(path + 'studio?section=documents')).documents[0]
            ?.state,
        { timeout: 15000, interval: 1500 },
      )
      .toBe('ready');
    expect(await a(path + 'studio', { op: 'search', profile: 'main', input: 'Ortodontia' })).toMatchObject({
      sources: [{ text: 'Ortodontia por 45000 Kz' }],
    });
    await b(
      path + 'agent',
      {
        active: true,
        name: 'Intruso',
        instructions: '',
      },
      403,
    );
    await a(path + 'channel', {
      phone: 'fake-' + id,
    });
    await a(path + 'agent', {
      name: 'Lia',
      personality: 'Formal',
      active: true,
      instructions: '',
    });
    await a(path + 'faq', {
      question: 'Horário?',
      answer: 'Das 8h às 18h.',
    });
    await a(path + 'test', {
      body: 'Qual é o horário?',
    });
    const [chat] = await a<{ id: string }[]>(path + 'chats');
    await b(path + 'history?id=' + chat.id, undefined, 403);
    await b(
      path + 'mode',
      {
        id: chat.id,
        mode: 'closed',
      },
      403,
    );
    await expect
      .poll(async () => await a(path + 'history?id=' + chat.id), {
        timeout: 20000,
        interval: 1500,
      })
      .toMatchObject([
        {
          author: 'contact',
        },
        {
          author: 'ai',
          status: 'accepted',
          body: 'Das 8h às 18h.',
        },
      ]);
    const history = await a<{ cursor: number }[]>(path + 'history?id=' + chat.id);
    const info = () => a<{ unread: number; revision: number; mode: string }>(path + 'chat?id=' + chat.id);
    const before = await info();
    expect(before.unread).toBe(1);
    await a(path + 'history?id=' + chat.id);
    expect(await info()).toEqual(before);
    await b(path + 'read', { id: chat.id, cursor: history[0].cursor }, 403);
    expect(await a(path + 'read', { id: chat.id, cursor: history[1].cursor })).toEqual({ changed: false });
    expect(await a(path + 'read', { id: chat.id, cursor: history[0].cursor })).toEqual({ changed: true });
    const read = await info();
    expect(read.unread).toBe(0);
    expect(await a(path + 'read', { id: chat.id, cursor: history[0].cursor })).toEqual({ changed: false });
    expect(await info()).toEqual(read);
    const studio = path + 'studio';
    await a(studio, {
      op: 'service',
      name: 'Limpeza',
      price: 2500000,
      active: true,
      duration: 30,
      conditions: 'Pagamento pendente',
      description: 'Consulta',
    });
    const agent = await a<{ id: string }>(studio, {
      op: 'profile',
      services: '*',
      resources: '*',
      name: 'Lia',
      personality: 'Formal',
      active: true,
      role: 'Vendedor',
      tools: ['propose_offer', 'create_confirmed_order', 'check_availability', 'create_appointment'],
    });
    await a(studio, { op: 'assign', channel: 'main', id: agent.id });
    expect(await a(studio, { op: 'preview', profile: agent.id, input: 'Saudações' })).toMatchObject({
      tool: 'social',
      reply: expect.stringContaining('Saudações! Sou Lia, assistente virtual.'),
      sources: [],
    });
    await a(studio, {
      op: 'resource',
      name: 'Ana',
      rules: { services: '*', days: [0, 1, 2, 3, 4, 5, 6], open: 0, close: 24 },
      calendar: 'fake',
    });
    async function turn(body: string, pattern: RegExp) {
      await a(path + 'test', { body });
      await expect
        .poll(
          async () => {
            const last = (await a<{ body: string; author: string }[]>(path + 'history?id=' + chat.id)).at(-1);
            return last?.author === 'ai' ? last.body : '';
          },
          { timeout: 15000, interval: 1500 },
        )
        .toMatch(pattern);
    }
    await turn('Comprar Limpeza', /Total/);
    await turn('sim', /Pedido/);
    await turn('Agendar', /Luanda/);
    await turn('1', /Confirma/);
    await turn('sim', /Reserva local/);
    await expect
      .poll(
        async () =>
          (await a<{ appointments: { sync: string }[] }>(studio + '?section=agenda')).appointments[0]?.sync,
        { timeout: 15000, interval: 1500 },
      )
      .toBe('simulated');
    const crm = await a<{ leads: { stage: string; booking_stage: string }[] }>(studio + '?section=pipeline');
    expect(crm.leads).toContainEqual(
      expect.objectContaining({ stage: 'Venda confirmada', booking_stage: 'Agendado' }),
    );
    await b(studio + '?section=pipeline', undefined, 403);
    await a(path + 'member', { email: other.email, role: 'agent' });
    await b(path + 'channels', { action: 'disable', id: 'main', version: 1 }, 403);
    await b(path + 'channels', undefined, 403);
    await b(path + 'servers', undefined, 403);
    expect(await a(path + 'servers')).toMatchObject({ admin: false, organizations: [], servers: [] });
    await a(
      path + 'servers',
      { action: 'add', name: 'Sem acesso', origin: 'https://wa.example.com', grants: [id] },
      409,
    );
    expect(await a(path + 'channel-list')).toMatchObject([{ id: 'main' }]);
    expect(await a(path + 'channels')).toMatchObject({ rows: [{ id: 'main' }] });
    const second = await a<{ id: string }>(path + 'channels', {
      action: 'add',
      name: 'Filial',
      provider: 'fake',
      external: 'local',
      profile: 'main',
      consent: true,
    });
    await a(path + 'channels', { action: 'simulate', id: second.id, version: 1, body: 'Horário?' });
    expect(await b(path + 'chats?channel=' + second.id)).toMatchObject([{ channelName: 'Filial' }]);
    expect(await b(path + 'chats?channel=main')).toMatchObject([{ channel: 'main' }]);
    await a(path + 'channels', { action: 'disable', id: second.id, version: 1 });
    await b(path + 'channels', { action: 'delete', id: second.id, version: 2, confirm: true }, 403);
    await a(path + 'channels', { action: 'delete', id: second.id, version: 2, confirm: true }, 409);
    await a(path + 'channels', { action: 'archive', id: second.id, version: 2, confirm: true });
    const [archived] = await b<{ id: string; archivedAt: number }[]>(path + 'chats?channel=' + second.id);
    expect(archived.archivedAt).toBeGreaterThan(0);
    await a(path + 'mode', { id: archived.id, mode: 'human' }, 409);
    const unused = await a<{ id: string }>(path + 'channels', {
      action: 'add',
      name: 'Teste',
      provider: 'fake',
      external: 'local',
      profile: 'main',
      consent: true,
    });
    await a(path + 'channels', { action: 'delete', id: unused.id, version: 1 }, 409);
    await a(path + 'channels', { action: 'delete', id: unused.id, version: 1, confirm: true });
    expect(await a(path + 'channel-list')).toHaveLength(2);
    expect(await b(path + 'chats?channel=' + second.id)).toMatchObject([{ channelName: 'Filial' }]);
    await a(path + 'mode', {
      id: chat.id,
      mode: 'human',
    });
    await a(path + 'send', {
      id: chat.id,
      body: 'Olá',
    });
    await expect
      .poll(async () => (await a<unknown[]>(path + 'history?id=' + chat.id)).at(-1), {
        timeout: 20000,
        interval: 1500,
      })
      .toMatchObject({
        author: 'human',
        status: 'accepted',
      });
  },
  60000,
);
