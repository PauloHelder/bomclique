// Local browser fixture. No production route, credential or Graph API access.
import app from '../src/server/index';
import { consume } from '../src/server/jobs';
import { sendFailure } from '../src/server/providers';
import type { Env } from '../src/server/core';
export { InboxHub } from '../src/server/live';
export default {
  ...app,
  async queue(messages: MessageBatch<string>, e: Env) {
    if (e.MODE !== 'local') throw Error('Local only');
    for (const m of messages.messages) {
      await consume(e, m.body, {
        async send(_phone, _to, text) {
          if (text === 'Recusa simulada')
            return sendFailure(400, { error: { code: 131030, is_transient: true } });
          return 'fake-' + crypto.randomUUID();
        },
      });
      m.ack();
    }
  },
};
