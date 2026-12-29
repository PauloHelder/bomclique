import { beforeEach, test, expect, vi } from 'vitest';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { receive, takeover, delivery, type Env } from '../src/server/core';
import { consume, reconcile } from '../src/server/jobs';
import { MetaWhatsAppProvider, sendFailure } from '../src/server/providers';
import { webhook } from '../src/server/webhook';
let db: DatabaseSync, e: Env;
const send = vi.fn(async (_id: string) => {});
function prepare(sql: string) {
  const stmt = db.prepare(sql);
  return {
    all: () => ({
      results: stmt.all()
    }),
    bind(...args: SQLInputValue[]) {
      // SQLite's JS driver treats numbered placeholders as named bindings.
      const values = sql.includes('?1') ? [Object.fromEntries(args.map((a, i) => ['?' + (i + 1), a]))] : args;
      const all = () => stmt.all(...(values as SQLInputValue[]));
      return {
        first: () => all()[0],
        all: () => ({
          results: all()
        }),
        run: () => ({
          meta: {
            changes: stmt.run(...(values as SQLInputValue[])).changes,
            rows_read: 0,
            rows_written: 0
          }
        })
      };
    }
  };
}
beforeEach(() => {
  send.mockClear();
  db = new DatabaseSync(':memory:');
  for (const f of ['migrations/0001.sql', 'tests/seed.sql']) db.exec(readFileSync(f, 'utf8'));
  db.exec("INSERT INTO user VALUES('u','Test','a@example.test',1,NULL,0,0);INSERT INTO memberships(organization_id,id,role) VALUES('demo0','u','owner')");
  e = {
    DB: {
      prepare,
      batch: (ops: {
        run: () => unknown;
      }[]) => {
        db.exec('BEGIN');
        try {
          const r = ops.map(s => s.run());
          db.exec('COMMIT');
          return Promise.resolve(r);
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      }
    },
    MODE: 'local',
    QUEUE: {
      send
    },
    META_SECRET: 'test'
  } as unknown as Env;
});
const incoming = (text: string | null = 'Qual é o horário?', id = 'm') => receive(e, 'fake0', id, 'person', 'Demo', text, Math.floor(Date.now() / 1000));
const one = (table: string) => db.prepare('SELECT * FROM ' + table).get()!;
const id = () => String(one('pending_jobs').id);
test('Webhook assinado, repetição, rejeição', async () => {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: {
            phone_number_id: 'fake0'
          },
          messages: [{
            from: 'person',
            id: 'm',
            timestamp: 123,
            type: 'text',
            text: {
              body: 'Olá'
            }
          }]
        }
      }]
    }]
  });
  const key = await crypto.subtle.importKey('raw', Buffer.from('test'), {
    name: 'HMAC',
    hash: 'SHA-256'
  }, false, ['sign']);
  const sig = Buffer.from(await crypto.subtle.sign('HMAC', key, Buffer.from(body))).toString('hex');
  for (const valid of [false, true, true]) expect(await webhook(e, new Request('https://example.test', {
    method: 'POST',
    body,
    headers: {
      'x-hub-signature-256': 'sha256=' + (valid ? sig : '0'.repeat(64))
    }
  }))).toBe(valid ? 200 : 403);
  for (const table of ['contacts', 'conversations', 'messages', 'pending_jobs']) expect(db.prepare('SELECT * FROM ' + table).all()).toHaveLength(1);
});
test('isolamento por FK', async () => {
  await incoming();
  expect(() => db.exec("INSERT INTO contact_identities(organization_id,id,contact) SELECT 'demo1','x',id FROM contacts")).toThrow();
});
test('falha após commit, reconciliação, concorrência, FAQ e entrega', async () => {
  send.mockRejectedValueOnce(Error());
  await incoming();
  await reconcile(e);
  expect(send).toHaveBeenCalledTimes(2);
  await Promise.all([consume(e, id()), consume(e, id())]);
  expect(one('pending_jobs').state).toBe('accepted');
  expect(db.prepare('SELECT * FROM outbound_attempts').all()).toHaveLength(1);
  const m = one("messages WHERE author='ai'");
  expect(m.body).toContain('8h');
  await delivery(e, 'fake0', String(m.external), 'read');
  await delivery(e, 'fake0', String(m.external), 'sent');
  expect(one("messages WHERE author='ai'").status).toBe('read');
});
test('desconhecida e agente inactivo', async () => {
  await incoming('Quanto custa?');
  await consume(e, id());
  expect(one('conversations').mode).toBe('human');
  db.exec("UPDATE agents SET active=0; UPDATE conversations SET mode='ai'");
  await incoming(undefined, 'm2');
  await consume(e, String(one("pending_jobs WHERE state='ready'").id));
  expect(one('conversations').mode).toBe('human');
  expect(send).toHaveBeenCalledTimes(2);
});
test('takeover e retoma invalidam trabalho antigo', async () => {
  await incoming();
  for (const mode of ['human', 'ai']) await takeover(e, 'demo0', String(one('conversations').id), mode, 'u');
  await consume(e, id());
  expect(one('pending_jobs').state).toBe('cancelled');
});
test('media sem resposta', async () => {
  await incoming(null);
  expect(one('conversations').mode).toBe('human');
  expect(send).not.toHaveBeenCalled();
});
test('rollback se o job não puder ser gravado', async () => {
  db.exec("CREATE TRIGGER failure BEFORE INSERT ON pending_jobs BEGIN SELECT RAISE(ABORT,'outbox'); END");
  await expect(incoming()).rejects.toThrow();
  for (const t of ['contacts', 'messages', 'conversations', 'incoming_events']) expect(one(t)).toBeUndefined();
});
test('janela de atendimento expirada', async () => {
  await incoming();
  db.exec('UPDATE conversations SET last_in=unixepoch()-86401');
  await consume(e, id());
  expect(one('outbound_attempts')).toBeUndefined();
});
test('tomada humana durante geração impede envio', async () => {
  await incoming();
  const v = String(one('conversations').id);
  e.MODE = 'staging';
  e.TEST_ORG = 'demo0';
  e.TEST_PHONE_ID = 'fake0';
  e.DAILY_AI = '1';
  e.AI = {
    run: async () => {
      await takeover(e, 'demo0', v, 'human', 'u');
      return {
        response: '0'
      };
    }
  } as unknown as Ai;
  await consume(e, id());
  expect(one('pending_jobs').state).toBe('cancelled');
  expect(one('outbound_attempts')).toBeUndefined();
});
test('tomada humana após início preserva resultado', async () => {
  await incoming();
  const v = String(one('conversations').id);
  await consume(e, id(), {
    send: async () => {
      await takeover(e, 'demo0', v, 'human', 'u');
      return 'ext';
    }
  });
  expect(one('conversations').mode).toBe('human');
  expect(one('pending_jobs').state).toBe('accepted');
});
test('crash em envio não volta à fila', async () => {
  await incoming();
  db.exec("UPDATE pending_jobs SET state='sending',due=0,lease='abc'");
  await reconcile(e);
  await consume(e, id());
  expect(one('pending_jobs').state).toBe('unknown');
  expect(one('conversations').mode).toBe('human');
});
test.each([true, false])('erro ambíguo %s', async ambiguous => {
  await incoming();
  const provider = {
    send: vi.fn(async () => {
      if (ambiguous) throw Error();
      return sendFailure(429);
    })
  };
  for (let i = 0; i < 4; i++) {
    db.exec('UPDATE pending_jobs SET due=0');
    await reconcile(e);
    await consume(e, id(), provider);
  }
  expect(provider.send).toHaveBeenCalledTimes(ambiguous ? 1 : 3);
  expect(one('pending_jobs').state).toBe(ambiguous ? 'unknown' : 'failed');
});
test.each([
  [400, 131030, 'permanent', 'failed', 1],
  [429, 130429, 'transient', 'failed', 3],
  [503, 131000, 'unknown', 'unknown', 1],
  [200, 131000, 'unknown', 'unknown', 1]
] as const)('Meta HTTP %i: diagnóstico e reentrega da fila', async (status, code, category, state, count) => {
  await incoming();
  const secret = 'token-privado 244999999999 mensagem-privada';
  const fetchMock = vi.fn(async () => Response.json({
    error: {code, error_subcode: 42, message: secret, error_data: {details: secret}}
  }, {status}));
  vi.stubGlobal('fetch', fetchMock);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const provider = new MetaWhatsAppProvider({...e, TEST_PHONE_ID:'fake0', META_TOKEN:secret});
    for (let n = 0; n < 4; n++) {
      await Promise.all([consume(e, id(), provider), consume(e, id(), provider)]);
      db.exec('UPDATE pending_jobs SET due=0');
      await reconcile(e);
    }
    expect(fetchMock).toHaveBeenCalledTimes(count);
    expect(one('pending_jobs')).toMatchObject({state, tries: count});
    const diagnostic = {category, httpStatus: status, metaCode: code, metaSubcode: 42};
    expect(JSON.parse(String(one('pending_jobs').reason))).toEqual(diagnostic);
    expect(one('conversations').mode).toBe('human');
    expect(one("messages WHERE author='ai'").status).toBe(state);
    expect(db.prepare('SELECT * FROM outbound_attempts').all()).toHaveLength(count);
    expect(log.mock.calls.map(([s]) => JSON.parse(s).diagnostic).filter(Boolean)).toEqual(Array(count).fill(diagnostic));
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/token-privado|244999999999|mensagem-privada|person|8h/);
  } finally {
    log.mockRestore();
    vi.unstubAllGlobals();
  }
});
test('recusa transitória seguida de sucesso limpa o erro e bloqueia duplicados', async () => {
  await incoming();
  const provider = {send: vi.fn().mockResolvedValueOnce(sendFailure(429)).mockResolvedValue('wamid.test')};
  await consume(e, id(), provider);
  await reconcile(e);
  await consume(e, id(), provider);
  expect(provider.send).toHaveBeenCalledTimes(1);
  db.exec('UPDATE pending_jobs SET due=0');
  await reconcile(e);
  await consume(e, id(), provider);
  await consume(e, id(), provider);
  expect(provider.send).toHaveBeenCalledTimes(2);
  expect(one('pending_jobs')).toMatchObject({state:'accepted', reason:null});
  expect(one("messages WHERE author='ai'").external).toBe('wamid.test');
});
test('alterar a organização autorizada impede recepção e envio anteriores',async()=>{
  await incoming()
  e.MODE='staging'
  e.TEST_PHONE_ID='fake0'
  e.TEST_ORG='demo1'
  await incoming('Olá','segunda')
  const provider={send:vi.fn(async()=> 'ext')}
  await consume(e,id(),provider)
  expect(provider.send).not.toHaveBeenCalled()
  expect(one('pending_jobs').state).toBe('cancelled')
  expect(db.prepare('SELECT id FROM messages').all()).toHaveLength(1)
})
