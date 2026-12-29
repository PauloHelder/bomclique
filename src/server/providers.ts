import { uuid, type Env } from './core';
import { z } from 'zod';
export type SendFailure = {
  category: 'permanent' | 'transient' | 'unknown';
  httpStatus: number | null;
  metaCode: number | null;
  metaSubcode: number | null;
};
const numericCode = z.number().int().min(0).max(99999999).optional().catch(undefined);
export function sendFailure(httpStatus: number | null, body?: unknown): SendFailure {
  const error = z.object({error: z.object({
    code: numericCode, error_subcode: numericCode, is_transient: z.literal(true).optional().catch(undefined)
  })}).safeParse(body).data?.error;
  const metaCode = error?.code ?? null;
  const metaSubcode = error?.error_subcode ?? null;
  // Only an explicit rejection can safely be retried after a POST.
  let category: SendFailure['category'] = 'unknown';
  if (httpStatus && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408) {
    const temporary = httpStatus === 429 || error?.is_transient ||
      [4, 17, 32, 613, 80007, 130429, 131056].includes(metaCode ?? -1);
    category = temporary && ![401, 403].includes(httpStatus) && metaCode !== 190 && metaCode !== 131030 ? 'transient' : 'permanent';
  }
  return { category, httpStatus, metaCode, metaSubcode };
}
export interface WhatsAppProvider {
  send(phone: string, to: string, text: string): Promise<string | SendFailure>;
}
export class FakeWhatsAppProvider implements WhatsAppProvider {
  async send() {
    return 'fake-' + uuid();
  }
}
export class MetaWhatsAppProvider implements WhatsAppProvider {
  constructor(private e: Env) {}
  async send(phone: string, to: string, text: string): Promise<string | SendFailure> {
    if (!this.e.META_TOKEN || !phone || phone !== this.e.TEST_PHONE_ID) {
      return { category: 'permanent', httpStatus: null, metaCode: null, metaSubcode: null };
    }
    const res = await fetch('https://graph.facebook.com/' + this.e.GRAPH_VERSION + '/' + phone + '/messages', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: 'Bearer ' + this.e.META_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: {
          body: text
        }
      }),
      signal: AbortSignal.timeout(10000)
    }).catch(() => null);
    if (!res) return sendFailure(null);
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) return sendFailure(res.status, body);
    const value = z.object({ messages: z.array(z.object({ id: z.string().trim().min(1) })).min(1) }).safeParse(body);
    return value.success ? value.data.messages[0].id : sendFailure(res.status, body);
  }
}
