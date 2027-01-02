import {
  applyReceipt,
  authorized,
  scoped,
  type Channel,
  batch,
  publish,
  query,
  uuid,
  type Env,
} from './core';
import { notifyInbox } from './live';
import { respond } from './engine';
import { providerFor, sendFailure, type WhatsAppProvider } from './providers';
export async function consume(e: Env, id: string, provider?: Pick<WhatsAppProvider, 'send'>) {
  const lease = uuid();
  const job = await e.DB.prepare(
    `UPDATE pending_jobs SET state='working',tries=tries+1,lease=?,due=unixepoch()+90
 WHERE id=? AND state='ready' AND tries<3 AND (kind='human' OR NOT EXISTS (
 SELECT 1 FROM pending_jobs prior WHERE prior.organization_id=pending_jobs.organization_id
 AND prior.conversation=pending_jobs.conversation AND prior.version=pending_jobs.version
 AND prior.kind='ai' AND prior.rowid<pending_jobs.rowid AND prior.state IN ('ready','working','retry','sending')
 )) RETURNING *`,
  )
    .bind(lease, id)
    .first<{
      organization_id: string;
      conversation: string;
      kind: string;
      version: number;
      tries: number;
    }>();
  if (!job) return;
  const { organization_id: o, conversation: v, kind, version, tries } = job,
    q = query(e, o);
  await notifyInbox(e, o, v);
  try {
    console.log(
      JSON.stringify({
        job: id,
        tries,
        state: 'working',
        queue_read: 1,
      }),
    );
    const data = await q(
      `SELECT coalesce(i.recipient,i.id) recipient,c.*,m.body FROM conversations x
 JOIN channels c ON c.organization_id=x.organization_id AND c.id=x.channel
 JOIN contact_identities i ON i.organization_id=x.organization_id AND i.contact=x.contact
 JOIN messages m ON m.organization_id=x.organization_id AND m.conversation=x.id
 WHERE x.organization_id=? AND x.id=? AND x.version=? AND x.mode=? AND x.transport IS NULL AND m.id=? AND x.last_in>unixepoch()-86400`,
      v,
      version,
      kind,
      id,
    ).first<
      Channel & {
        recipient: string;
        phone: string;
        body: string;
      }
    >();
    const finish = (state: string, reason: string) =>
      q(
        "UPDATE pending_jobs SET state=?2,reason=?3 WHERE organization_id=?1 AND id=?4 AND lease=?5 AND state='working'",
        state,
        reason,
        id,
        lease,
      );
    if (
      !data?.enabled ||
      data.send_blocked ||
      !(await authorized(e, data)) ||
      (data.provider === 'evolution' && data.state !== 'open')
    ) {
      await finish('cancelled', 'version/window/channel').run();
      return;
    }
    try {
      provider ??= await providerFor(e, data);
    } catch {
      await finish('cancelled', 'config').run();
      return;
    }
    let text: string | null = data.body;
    let handoff = '';
    if (kind === 'ai') {
      try {
        const decision = await respond(e, o, data.body, { id, conversation: v, version, lease });
        text = decision.reply;
        handoff = decision.handoff || '';
      } catch {
        const live = await q(
          "SELECT 1 FROM conversations WHERE organization_id=? AND id=? AND version=? AND mode='ai'",
          v,
          version,
        ).first();
        if (!live) {
          await finish('cancelled', 'paused').run();
          return;
        }
        text = null;
      }
    }
    if (!text) {
      await batch(e, [
        finish('handoff', 'FAQ/AI'),
        q(
          `UPDATE conversations SET mode='human',handoff=COALESCE((SELECT NULLIF(reason,'') FROM runs WHERE organization_id=?1 AND id=?5),'coverage'),version=version+1 WHERE organization_id=?1 AND id=?2 AND version=?3 AND EXISTS(SELECT 1 FROM pending_jobs WHERE organization_id=?4 AND id=?5 AND lease=?6 AND state='handoff')`,
          v,
          version,
          o,
          id,
          lease,
        ),
      ]);
      return;
    }
    if (kind === 'ai') {
      await q(
        "UPDATE pending_jobs SET phase='prepared',changed=unixepoch() WHERE organization_id=? AND id=? AND lease=? AND state='working'",
        id,
        lease,
      ).run();
      await notifyInbox(e, o, v);
    }
    // A transição atómica para sending é o início do envio.
    const locked = await batch(e, [
      q(
        `UPDATE pending_jobs SET state='sending',due=unixepoch()+90 WHERE organization_id=? AND id=? AND lease=? AND state='working'
 AND EXISTS(SELECT 1 FROM conversations WHERE organization_id=? AND id=? AND version=? AND mode=? AND transport IS NULL AND last_in>unixepoch()-86400)
 AND EXISTS(SELECT 1 FROM channels WHERE organization_id=? AND id=? AND version=? AND enabled=1 AND send_blocked=0 AND (provider!='evolution' OR state='open'))
 AND (kind='human' OR EXISTS(SELECT 1 FROM runs r WHERE r.organization_id=? AND r.id=? AND r.reply IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM json_each(r.sources) src WHERE
 CASE WHEN json_extract(src.value,'$.doc')='FAQ' THEN NOT EXISTS(
 SELECT 1 FROM knowledge_items f WHERE f.organization_id=r.organization_id AND f.id=json_extract(src.value,'$.id') AND f.answer=coalesce(json_extract(src.value,'$.original'),f.answer)
 AND (coalesce(json_extract(src.value,'$.prefix'),'')||coalesce(json_extract(src.value,'$.formatted'),f.answer)||coalesce(json_extract(src.value,'$.suffix'),''))=r.reply)
 ELSE NOT EXISTS(SELECT 1 FROM documents d WHERE d.organization_id=r.organization_id AND d.id=json_extract(src.value,'$.doc')
 AND d.version=json_extract(src.value,'$.version') AND d.visibility='agents' AND d.state='ready') END)))`,
        id,
        lease,
        o,
        v,
        version,
        kind,
        o,
        data.id,
        data.version,
        o,
        id,
      ),
      q(
        "INSERT INTO outbound_attempts(organization_id,id,job,state) SELECT ?,?,?,'sending' WHERE changes()=1",
        lease,
        id,
      ),
      // Transfer at the same boundary as the notice. The version fence cancels
      // later AI jobs even if the provider times out while sending the notice.
      ...(handoff
        ? [
            q(
              "UPDATE conversations SET mode='human',handoff=?2,version=version+1 WHERE organization_id=?1 AND id=?3 AND version=?4 AND changes()=1",
              handoff,
              v,
              version,
            ),
            q(
              "UPDATE pending_jobs SET version=version+1 WHERE organization_id=? AND id=? AND lease=? AND state='sending' AND changes()=1",
              id,
              lease,
            ),
          ]
        : []),
    ]);
    if (!locked[0].meta.changes) {
      await finish('cancelled', 'paused').run();
      return;
    }
    const started = notifyInbox(e, o, v);
    let outcome: Awaited<ReturnType<WhatsAppProvider['send']>>;
    try {
      outcome = await provider.send(data.phone, data.recipient, text);
    } catch {
      outcome = sendFailure(null);
    }
    const external = typeof outcome === 'string' && outcome ? scoped(data, outcome) : null;
    const failure = typeof outcome === 'string' ? (external ? null : sendFailure(null)) : outcome;
    const state = !failure
      ? 'accepted'
      : failure.category === 'unknown'
        ? 'unknown'
        : failure.category === 'transient' && tries < 3 && !handoff
          ? 'retry'
          : 'failed';
    const result = [
      q('UPDATE outbound_attempts SET state=?2 WHERE organization_id=?1 AND id=?3', state, lease),
      q(
        'UPDATE pending_jobs SET state=?2,due=unixepoch()+?3,reason=?4 WHERE organization_id=?1 AND id=?5 AND lease=?6',
        state,
        60 * 2 ** tries,
        failure ? JSON.stringify(failure) : null,
        id,
        lease,
      ),
      q('UPDATE conversations SET updated=unixepoch() WHERE organization_id=? AND id=?', v),
    ];
    if (kind === 'ai' && state === 'accepted')
      result.push(
        q(
          "UPDATE runs SET acknowledged=(SELECT max(m.rowid) FROM messages m WHERE m.organization_id=runs.organization_id AND m.conversation=runs.conversation AND m.author='contact') WHERE organization_id=? AND id=?",
          id,
        ),
      );
    if (kind === 'human')
      result.push(
        q(
          'UPDATE messages SET status=?2,external=?3 WHERE organization_id=?1 AND id=?4',
          state,
          external,
          id,
        ),
      );
    else if (state !== 'retry')
      result.push(
        q(
          "INSERT INTO messages(organization_id,id,conversation,body,author,status,external) VALUES(?,?,?,?,'ai',?,?)",
          lease,
          v,
          text,
          state,
          external,
        ),
      );
    if (['unknown', 'failed'].includes(state))
      result.push(
        q(
          'UPDATE conversations SET transport=?2,diagnostic=?3,version=version+1 WHERE organization_id=?1 AND id=?4 AND version=?5',
          state,
          JSON.stringify(failure),
          v,
          handoff ? version + 1 : version,
        ),
      );
    result.push(
      q(
        `UPDATE channels SET last_delivery=coalesce((SELECT status FROM receipts WHERE organization_id=?1 AND channel=?4 AND external=?6),?2),
      error=CASE WHEN provider='evolution' AND ?7=404 AND send_blocked=0 THEN 'instanceMissing' WHEN ?3=131030 AND enabled=1 AND send_blocked=0 THEN '131030' ELSE error END
      WHERE organization_id=?1 AND id=?4 AND version=?5`,
        state,
        failure?.metaCode ?? null,
        data.id,
        data.version,
        external,
        failure?.httpStatus ?? null,
      ),
    );
    if (external) result.push(applyReceipt(e, o, data.id, external));
    if (
      failure?.category === 'permanent' &&
      ([190, 131031].includes(failure.metaCode ?? 0) ||
        (failure.metaCode !== 131030 && [401, 403].includes(failure.httpStatus ?? 0)))
    )
      result.push(
        q(
          "UPDATE channels SET send_blocked=1,state='error',error=?2 WHERE organization_id=?1 AND id=?3 AND version=?4",
          String([190, 131031].includes(failure.metaCode ?? 0) ? failure.metaCode : 'auth'),
          data.id,
          data.version,
        ),
      );
    // A lease already classified as unknown by the reconciler cannot be reopened.
    result.unshift(
      q(
        "INSERT INTO booking_checks(organization_id,id,valid) SELECT ?1,?2,EXISTS(SELECT 1 FROM pending_jobs WHERE organization_id=?1 AND id=?3 AND lease=?2 AND state='sending')",
        lease,
        id,
      ),
    );
    // Commit the provider outcome without waiting for a slow fan-out.
    await Promise.all([batch(e, result), started]);
    console.log(
      JSON.stringify({
        job: id,
        state,
        tries,
        ...(failure && { diagnostic: failure }),
      }),
    );
  } finally {
    await notifyInbox(e, o, v);
  }
}
export async function reconcile(e: Env) {
  await e.DB.prepare(
    'DELETE FROM receipts WHERE rowid IN (SELECT rowid FROM receipts WHERE created<unixepoch()-604800 LIMIT 100)',
  )
    .bind()
    .run();
  const rows = await e.DB.prepare(
    "SELECT id,organization_id,state,lease,tries FROM pending_jobs WHERE state IN ('ready','retry','working','sending') AND due<=unixepoch() ORDER BY due LIMIT 8",
  ).all<{
    id: string;
    organization_id: string;
    state: string;
    lease: string;
    tries: number;
  }>();
  for (const { id, organization_id: o, state, lease, tries } of rows.results) {
    const q = query(e, o);
    const next = state === 'sending' ? 'unknown' : tries >= 3 ? 'failed' : 'ready';
    const updates = [
      q(
        'UPDATE pending_jobs SET state=?2,due=unixepoch()+120,reason=COALESCE(?3,reason) WHERE organization_id=?1 AND id=?4 AND state=?5 AND due<=unixepoch()',
        next,
        next === 'unknown' ? JSON.stringify(sendFailure(null)) : null,
        id,
        state,
      ),
    ];
    if (next === 'unknown')
      updates.push(
        q(
          "UPDATE outbound_attempts SET state='unknown' WHERE organization_id=? AND id=? AND state='sending'",
          lease,
        ),
      );
    if (next !== 'ready')
      updates.push(
        q(
          `UPDATE conversations SET transport=CASE WHEN ?3='unknown' THEN 'unknown' ELSE transport END,diagnostic=NULL,handoff=CASE WHEN ?3='failed' THEN 'processing' ELSE handoff END,mode=CASE WHEN ?3='failed' THEN 'human' ELSE mode END,version=version+1 WHERE organization_id=?1 AND EXISTS(
 SELECT 1 FROM pending_jobs j WHERE j.organization_id=conversations.organization_id AND j.conversation=conversations.id
 AND j.version=conversations.version AND j.id=?2 AND j.state=?3)`,
          id,
          next,
        ),
      );
    if (next !== 'ready')
      updates.push(
        q(
          "UPDATE messages SET status=?2 WHERE organization_id=?1 AND id=?3 AND author='human' AND status IN ('pending','retry') AND EXISTS(SELECT 1 FROM pending_jobs WHERE organization_id=?1 AND id=?3 AND state=?2)",
          next,
          id,
        ),
      );
    const r = await batch(e, updates);
    if (r[0].meta.changes) await notifyInbox(e, o, undefined, id);
    if (next === 'ready' && r[0].meta.changes) await publish(e, o, id);
  }
}
