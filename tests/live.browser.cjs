const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const base = 'http://localhost:8791';
(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
  const frames = [],
    errors = [];
  const pages = [];
  try {
    async function session() {
      const page = await browser.newPage();
      pages.push(page);
      page.setDefaultTimeout(12000);
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('response', (r) => {
        if (r.status() === 429) console.log('Rate limit', new URL(r.url()).pathname);
      });
      page.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(JSON.parse(String(f.payload)))));
      await page.addInitScript(() => {
        const WS = WebSocket;
        window.WebSocket = class extends WS {
          constructor(...args) {
            super(...args);
            window.currentSocket = this;
          }
        };
      });
      const post = async (path, data) => {
        const r = await page.request.post(base + '/api/' + path, { data, headers: { Origin: base } });
        assert.equal(r.status(), 200, path + ' ' + r.status());
        return r.json();
      };
      const email = crypto.randomUUID() + '@example.test';
      await post('auth/sign-up/email', { email, password: crypto.randomUUID(), name: 'QA' });
      return { page, email, post };
    }
    const a = await session(),
      b = await session();
    const { id } = await a.post('orgs', { name: 'Sorriso Live' });
    const other = await a.post('orgs', { name: 'Isolada' });
    const op = (key, data) => a.post('o/' + id + '/' + key, data);
    await op('member', { email: b.email, role: 'agent' });
    await op('channel', { phone: 'fake-' + id });
    await op('agent', { name: 'Lia', instructions: '', active: true });
    await op('faq', { question: 'Horário?', answer: 'Resposta automática' });
    await op('faq', { question: 'Recusar?', answer: 'Recusa simulada' });
    const inbox = async (p) => {
      await p.goto(base);
      await p.getByRole('button', { name: 'Sorriso Live', exact: true }).click();
      await p.locator('nav button[title=Omnichat]').click();
      await p.getByText('Em tempo real', { exact: true }).waitFor();
    };
    await Promise.all(pages.map(inbox));
    const denied = await b.page.request.get(base + '/api/o/' + other.id + '/live', {
      headers: { Origin: base },
    });
    assert.equal(denied.status(), 403);
    await op('test', { body: 'Horário?' });
    const both = (fn) => Promise.all(pages.map(fn));
    await both(async (p) => {
      await p.locator('.conversation .count').waitFor();
      await p.locator('.conversation').click();
      await p.locator('.history .out').getByText('Resposta automática', { exact: true }).waitFor();
    });
    console.log('2 sockets, counters, automatic reply, tenant isolation OK');
    await a.page.locator('nav button[title="Visão geral"]').click();
    await a.page.locator('nav button[title="Omnichat"]').click();
    await a.page.locator('.conversation').click();
    await a.page.getByText('Atendimento automático', { exact: true }).waitFor();
    await inbox(a.page);
    await a.page.locator('.conversation').click();
    await a.page.getByText('Atendimento automático', { exact: true }).waitFor();
    await b.page.evaluate(() => window.currentSocket.close());
    await op('test', { body: 'Horário?' });
    await both(async (p) => {
      await p.locator('.history .out').nth(1).waitFor();
      assert.equal(await p.locator('.history .out').count(), 2);
    });
    await b.page.getByText('Em tempo real', { exact: true }).waitFor();
    console.log('reload, mode and reconnect OK');
    await op('test', { body: 'Recusar?' });
    await both(async (p) => {
      await p.getByText(/Meta 131030/).waitFor();
      const last = await p.locator('.history .out').last().innerText();
      assert.match(last, /Falha/);
      assert.doesNotMatch(last, /Entregue|A processar|Aceite/);
      assert.match(await p.locator('.chat header').innerText(), /Atendimento IA/);
    });
    await op('test', { body: 'Horário?' });
    await both((p) => p.locator('.history article').nth(6).waitFor());
    await a.page.getByText('Reactivar envios').evaluate((el) => {
      window.confirm = () => true;
      el.click();
    });
    await both((p) => p.getByText('Atendimento automático', { exact: true }).waitFor());
    assert.equal(await b.page.locator('.history .out').count(), 3);
    console.log('131030, blocked, reactivation without replay OK');
    await a.page.getByText('Assumir conversa', { exact: true }).click();
    await both((p) => p.locator('.wa-compose textarea').waitFor());
    await b.page.locator('.wa-compose textarea').fill('Rascunho');
    await op('test', { body: 'Outra pergunta' });
    await b.page.getByText('Outra pergunta', { exact: true }).last().waitFor();
    assert.equal(await b.page.locator('.wa-compose textarea').inputValue(), 'Rascunho');
    await inbox(a.page);
    await a.page.locator('.conversation').click();
    await a.page.locator('.wa-compose textarea').waitFor();
    await b.post('auth/sign-out', {});
    await op('test', { body: 'Privado' });
    await b.page.getByText('Boas-vindas').waitFor();
    assert(frames.length);
    for (const f of frames) assert.deepEqual(Object.keys(f).sort(), ['conversation', 'version']);
    assert.deepEqual(errors, []);
    console.log('human mode persisted, drafts, revoked session, safe frames OK', frames.length);
  } catch (e) {
    for (const p of pages)
      console.log(
        (
          await p
            .locator('body')
            .innerText()
            .catch(() => '')
        ).slice(-350),
      );
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
