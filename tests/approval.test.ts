import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';
import {
  Miniflare,
  Response as WorkerResponse,
  convertV4MiniflareOptions,
  type V4MiniflareOptions,
} from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { expect, test } from 'vitest';

test('Worker • aprovação com DNS simulado recusa 302 e aceita A/AAAA sem alterar flags', async () => {
  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  const { outputFiles } = await build({
    entryPoints: [config.main],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    conditions: ['workerd', 'worker'],
    external: ['node:*', 'cloudflare:*'],
  });
  const base = config.vars.BASE_URL;
  const requests: URL[] = [];
  let redirect = true;
  const bindings = { ...config.vars, BETTER_AUTH_SECRET: randomUUID() + randomUUID() };
  const options: V4MiniflareOptions = {
    modules: true,
    script: outputFiles[0].text,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings,
    d1Databases: ['DB'],
    ratelimits: {
      LIMIT: { namespace_id: config.ratelimits[0].namespace_id, simple: config.ratelimits[0].simple },
    },
    outboundService(request) {
      const url = new URL(request.url);
      requests.push(url);
      if (url.origin !== 'https://cloudflare-dns.com' || url.pathname !== '/dns-query')
        return new WorkerResponse(null, { status: 403 });
      const type = Number(url.searchParams.get('type'));
      if (redirect && type === 28)
        return new WorkerResponse(null, { status: 302, headers: { Location: 'https://redirect.example/' } });
      const data = type === 1 ? '93.184.216.34' : '2606:4700:4700::1111';
      return WorkerResponse.json({ Status: 0, Answer: [{ type, data }] });
    },
  };
  const worker = new Miniflare(convertV4MiniflareOptions(options));
  let cookie = '';
  async function post(path: string, body: object, status = 200) {
    const res = await worker.dispatchFetch(base + '/api/' + path, {
      method: 'POST',
      headers: { origin: base, cookie, 'x-forwarded-for': '192.0.2.10', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const session = res.headers.getSetCookie().find((v) => v.includes('session_token'));
    if (session) cookie = session.split(';')[0];
    expect(res.status, path).toBe(status);
    return res.json() as Promise<{ id: string; user: { id: string } }>;
  }
  try {
    const db = await worker.getD1Database('DB');
    for (const file of readdirSync('migrations')
      .filter((n) => n.endsWith('.sql'))
      .sort()) {
      const sql = readFileSync('migrations/' + file, 'utf8');
      for (const statement of unstable_splitSqlQuery(sql)) await db.prepare(statement).run();
    }
    const { user } = await post('auth/sign-up/email', {
      name: 'Admin',
      email: 'admin@example.test',
      password: randomUUID(),
    });
    await worker.setOptions(
      convertV4MiniflareOptions({ ...options, bindings: { ...bindings, PLATFORM_ADMIN_IDS: user.id } }),
    );
    const { id: org } = await post('orgs', { name: 'Demo' });
    const path = 'o/' + org + '/servers';
    const { id } = await post(path, {
      action: 'add',
      name: 'Alpha',
      origin: 'https://alpha.example.com',
      grants: [org],
    });
    const approve = { action: 'approve', id, version: 1 };
    const current = await worker.getD1Database('DB');
    const stored = () =>
      current.prepare('SELECT status,addresses,version FROM evolution_servers WHERE id=?').bind(id).first();
    await post(path, approve, 409);
    expect(await stored()).toMatchObject({ status: 'pending', addresses: null, version: 1 });
    redirect = false;
    await post(path, approve);
    expect(await stored()).toMatchObject({
      status: 'approved',
      version: 2,
      addresses: JSON.stringify(['2606:4700:4700::1111', '93.184.216.34']),
    });
    expect(requests.map((url) => url.searchParams.get('type')).sort()).toEqual(['1', '1', '28', '28']);
    for (const url of requests) {
      expect(url.origin).toBe('https://cloudflare-dns.com');
      expect(url.searchParams.get('name')).toBe('alpha.example.com');
    }
  } finally {
    await worker.dispose();
  }
}, 30000);
