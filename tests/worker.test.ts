import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
const base = 'http://localhost:8787';
function browser() {
  let cookie = '';
  return async <T = unknown>(path: string, input?: object, status = 200) => {
    const res = await fetch(base + '/api/' + path, {
      method: input ? 'POST' : 'GET',
      headers: {
        cookie,
        origin: base,
        'content-type': 'application/json'
      },
      body: input ? JSON.stringify(input) : undefined
    });
    const fresh = res.headers.getSetCookie().find(v => v.includes('session_token'));
    if (fresh) cookie = fresh.split(';')[0];
    if (status === 200) expect(res.ok, path).toBe(true);else expect(res.status, path).toBe(status);
    return await res.json() as T;
  };
}
test.skipIf(process.env.WORKER_TEST !== '1')('Wrangler local • sessão, isolamento, fila e atendimento', async () => {
  const a = browser(),
    b = browser();
  const account = () => ({
    name: 'Demo',
    email: randomUUID() + '@example.test',
    password: randomUUID()
  });
  const user = account();
  expect((await a<{local:boolean}>('config')).local).toBe(true);
  await a('orgs', undefined, 401);
  await a('auth/sign-up/email', user);
  await a('auth/sign-out', {});
  await a('orgs', undefined, 401);
  await a('auth/sign-in/email', user);
  await b('auth/sign-up/email', account());
  const {
    id
  } = await a<{id:string}>('orgs', {
    name: 'Teste local'
  });
  const path = 'o/' + id + '/';
  await b(path + 'dashboard', undefined, 403);
  await b(path + 'agent', {
    active: true,
    name: 'Intruso',
    instructions: ''
  }, 403);
  await a(path + 'channel', {
    phone: 'fake-' + id
  });
  await a(path + 'agent', {
    name: 'Lia',
    active: true,
    instructions: ''
  });
  await a(path + 'faq', {
    question: 'Horário?',
    answer: 'Das 8h às 18h.'
  });
  await a(path + 'test', {
    body: 'Qual é o horário?'
  });
  const [chat] = await a<{id:string}[]>(path + 'chats');
  await b(path + 'history?id=' + chat.id, undefined, 403);
  await b(path + 'mode', {
    id: chat.id,
    mode: 'closed'
  }, 403);
  await expect.poll(async () => await a(path + 'history?id=' + chat.id), {
    timeout: 20000,
    interval: 1500
  }).toMatchObject([{
    author: 'contact'
  }, {
    author: 'ai',
    status: 'accepted',
    body: 'Das 8h às 18h.'
  }]);
  await a(path + 'mode', {
    id: chat.id,
    mode: 'human'
  });
  await a(path + 'send', {
    id: chat.id,
    body: 'Olá'
  });
  await expect.poll(async () => (await a<unknown[]>(path + 'history?id=' + chat.id)).at(-1), {
    timeout: 20000,
    interval: 1500
  }).toMatchObject({
    author: 'human',
    status: 'accepted'
  });
}, 60000);
