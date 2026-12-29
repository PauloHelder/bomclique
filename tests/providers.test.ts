import { afterEach, expect, test, vi } from 'vitest';
import { MetaWhatsAppProvider, sendFailure } from '../src/server/providers';
import type { Env } from '../src/server/core';

afterEach(() => vi.unstubAllGlobals());
const provider = new MetaWhatsAppProvider({
  GRAPH_VERSION: 'v23.0', TEST_PHONE_ID: 'test', META_TOKEN: 'private'
} as Env);
const send = () => provider.send('test', 'recipient', 'private message');

test.each([
  [400, {code: 190, error_subcode: 463}, 'permanent'],
  [403, {is_transient: true}, 'permanent'],
  [400, {code: 131056}, 'transient'],
  [400, {is_transient: true}, 'transient'],
  [400, {is_transient: 'true'}, 'permanent'],
  [408, {is_transient: true}, 'unknown'],
  [502, {is_transient: true}, 'unknown'],
  [307, {}, 'unknown']
] as const)('HTTP %i com %j', (status, error, category) => {
  expect(sendFailure(status, {error}).category).toBe(category);
});

test('só admite códigos numéricos curtos', () => {
  expect(sendFailure(400, {error: {
    code: 'private', error_subcode: 244999999999, message: 'private message'
  }})).toEqual({category:'permanent', httpStatus:400, metaCode:null, metaSubcode:null});
});

test('timeout, resposta ilegível e sucesso confirmado', async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error('private'))
    .mockResolvedValueOnce(new Response('private'))
    .mockResolvedValueOnce(new Response('', {status:429}))
    .mockResolvedValueOnce(Response.json({messages:[{id:'wamid.test'}]}));
  vi.stubGlobal('fetch', request);
  expect(await send()).toEqual(sendFailure(null));
  expect(await send()).toEqual(sendFailure(200));
  expect(await send()).toEqual(sendFailure(429));
  expect(await send()).toBe('wamid.test');
  expect(request.mock.calls[0][1].redirect).toBe('manual');
});

test('configuração inválida impede o POST', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  expect(await provider.send('wrong', 'recipient', 'text')).toMatchObject({category:'permanent'});
  expect(request).not.toHaveBeenCalled();
});
