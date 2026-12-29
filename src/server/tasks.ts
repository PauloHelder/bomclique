import { batch, query, uuid, type Env } from './core';
import { ingest, enqueue, type Task } from './knowledge';
import { syncCalendar } from './calendar';
export async function work(e: Env, id: string) {
  const lease = uuid();
  const t = await e.DB.prepare(
    `UPDATE tasks SET state='working',due=unixepoch()+120,tries=tries+1,lease=? WHERE id=? AND state IN ('pending','working') AND due<=unixepoch() AND tries<3 AND (kind!='calendar' OR NOT EXISTS(SELECT 1 FROM tasks prev WHERE prev.organization_id=tasks.organization_id AND prev.kind='calendar' AND prev.target=tasks.target AND prev.version<tasks.version AND prev.state='working' AND prev.due>unixepoch())) RETURNING *`,
  )
    .bind(lease, id)
    .first<Task>();
  if (!t) return;
  const q = query(e, t.organization_id);
  try {
    const done = t.kind === 'embed' ? await ingest(e, t) : await syncCalendar(e, t);
    await q(
      'UPDATE tasks SET state=?2,tries=0,due=unixepoch() WHERE organization_id=?1 AND id=?3 AND lease=?4',
      done ? 'done' : 'pending',
      id,
      lease,
    ).run();
    if (!done) await enqueue(e, id);
  } catch {
    const failed = t.tries >= 3;
    const ops = [
      q(
        'UPDATE tasks SET state=?2,due=unixepoch()+60 WHERE organization_id=?1 AND id=?3 AND lease=?4',
        failed ? 'failed' : 'pending',
        id,
        lease,
      ),
    ];
    if (failed)
      ops.push(
        q(
          t.kind === 'embed'
            ? "UPDATE documents SET state='failed' WHERE organization_id=? AND id=? AND version=? AND visibility='agents' AND changes()=1"
            : "UPDATE appointments SET sync='failed' WHERE organization_id=? AND id=? AND version=? AND changes()=1",
          t.target,
          t.version,
        ),
      );
    await batch(e, ops);
  }
}
export async function recover(e: Env) {
  const expired = await e.DB.prepare(
    "SELECT * FROM tasks WHERE state='working' AND due<=unixepoch() AND tries>=3 LIMIT 4",
  ).all<Task>();
  for (const t of expired.results) {
    const q = query(e, t.organization_id);
    await batch(e, [
      q(
        "UPDATE tasks SET state='failed' WHERE organization_id=? AND id=? AND state='working' AND due<=unixepoch()",
        t.id,
      ),
      q(
        t.kind === 'embed'
          ? "UPDATE documents SET state='failed' WHERE organization_id=? AND id=? AND version=? AND changes()=1"
          : "UPDATE appointments SET sync='failed' WHERE organization_id=? AND id=? AND version=? AND changes()=1",
        t.target,
        t.version,
      ),
    ]);
  }
  const due = await e.DB.prepare(
    "SELECT id FROM tasks WHERE state IN ('pending','working') AND due<=unixepoch() ORDER BY due LIMIT 8",
  ).all<{ id: string }>();
  for (const t of due.results) await enqueue(e, t.id);
  await e.DB.prepare(
    "UPDATE leads SET memory='{}',turns=0 WHERE rowid IN(SELECT rowid FROM leads WHERE updated<unixepoch()-604800 AND memory!='{}' LIMIT 100)",
  ).run();
  await e.DB.prepare(
    'UPDATE runs SET reply=NULL WHERE rowid IN(SELECT rowid FROM runs WHERE created<unixepoch()-604800 AND reply IS NOT NULL LIMIT 100)',
  ).run();
}
