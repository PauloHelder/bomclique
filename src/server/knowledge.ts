import { clean, intent, sections, schedule } from './rag';
import { z } from 'zod';
import { batch, query, uuid, words, type Env } from './core';
import { deadline, Embeddings, embedModel, Fault, hash, short } from './intelligence';
export type Task = {
  id: string;
  organization_id: string;
  kind: string;
  target: string;
  version: number;
  tries: number;
};
export function task(e: Env, o: string, id: string, kind: string, target: string, version: number) {
  return query(e, o)(
    'INSERT INTO tasks(organization_id,id,kind,target,version) VALUES(?,?,?,?,?)',
    id,
    kind,
    target,
    version,
  );
}
export async function enqueue(e: Env, id: string) {
  try {
    await e.QUEUE.send('task:' + id);
  } catch {
    /* scheduled recovery */
  }
}
export const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
export function splitText(text: string) {
  const out: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + 2200, text.length);
    if (end < text.length) {
      for (const sep of ['\n#', '\n\n', '\n', ' ']) {
        const i = text.lastIndexOf(sep, end);
        if (i > start + 1400) {
          end = i;
          break;
        }
      }
    }
    out.push(text.slice(start, end));
    if (end === text.length) break;
    start = end - 300;
  }
  return out;
}
export interface VectorStore {
  upsert(v: VectorizeVector[]): Promise<void>;
  search(vector: number[], bases: string[]): Promise<{ id: string; score: number }[]>;
  delete(ids: string[]): Promise<void>;
}
export class Index implements VectorStore {
  constructor(
    private db: VectorizeIndex,
    private org: string,
  ) {}
  async upsert(v: VectorizeVector[]) {
    await deadline(this.db.upsert(v.map((row) => ({ ...row, namespace: this.org }))));
  }
  async search(v: number[], bases: string[]) {
    if (!bases.length) return [];
    return (
      await deadline(
        this.db.query(v, {
          namespace: this.org,
          topK: 6,
          filter: { base: { $in: bases } },
          returnMetadata: 'none',
        }),
      )
    ).matches;
  }
  async delete(ids: string[]) {
    if (ids.length) await deadline(this.db.deleteByIds(ids));
  }
}
type Doc = {
  id: string;
  title: string;
  category: string;
  content: string;
  version: number;
  visibility: string;
  state: string;
};
export async function saveDocument(e: Env, o: string, raw: unknown) {
  const d = z
    .object({
      id: short.optional(),
      title: short,
      category: short,
      content: z
        .string()
        .trim()
        .min(1)
        .max(Number(e.MAX_CHARS || 32000)),
      visibility: z.enum(['agents', 'private', 'inactive', 'deleted']).default('agents'),
      version: z.coerce.number().int().default(0),
    })
    .parse(raw);
  const q = query(e, o),
    id = d.id || uuid(),
    v = d.version + 1,
    tid = uuid();
  if (!d.id && d.version !== 0) throw new Fault('invalid');
  const state = d.visibility === 'agents' ? 'pending' : 'inactive';
  const content = d.visibility === 'deleted' ? '' : d.content;
  const ops = [
    d.id
      ? q(
          `UPDATE documents SET title=?2,category=?3,content=?4,version=version+1,visibility=?5,state=?6,updated=unixepoch()
 WHERE organization_id=?1 AND id=?7 AND version=?8 AND visibility!='deleted'`,
          d.title,
          d.category,
          content,
          d.visibility,
          state,
          id,
          d.version,
        )
      : q(
          `INSERT INTO documents(organization_id,id,title,category,content,version,visibility,state) SELECT ?1,?2,?3,?4,?5,1,?6,?7
 WHERE (SELECT count(*) FROM documents WHERE organization_id=?1 AND visibility!='deleted')<?8`,
          id,
          d.title,
          d.category,
          content,
          d.visibility,
          state,
          Number(e.MAX_DOCS || 30),
        ),
    q(
      "INSERT INTO tasks(organization_id,id,kind,target,version) SELECT ?,?,'embed',?,? WHERE changes()=1",
      tid,
      id,
      v,
    ),
    q(
      "UPDATE chunks SET content='',state='obsolete' WHERE organization_id=? AND doc=? AND version<? AND changes()=1",
      id,
      v,
    ),
  ];
  if (!(await batch(e, ops))[0].meta.changes) throw new Fault('conflict');
  await enqueue(e, tid);
  return { id, version: v };
}
export async function ingest(e: Env, t: Task) {
  const { organization_id: o, target: id, version: v } = t,
    q = query(e, o);
  const doc = await q(
    'SELECT * FROM documents WHERE organization_id=? AND id=? AND version=?',
    id,
    v,
  ).first<Doc>();
  if (!doc) return true;
  const remote = e.MODE !== 'local';
  if (remote && !e.VECTOR) throw new Fault('config');
  const store = remote ? new Index(e.VECTOR!, o) : null;
  const old = (
    await q('SELECT id FROM chunks WHERE organization_id=? AND doc=? AND version<? LIMIT 40', id, v).all<{
      id: string;
    }>()
  ).results;
  if (old.length) {
    await store?.delete(old.map((x) => x.id));
    await q(
      'DELETE FROM chunks WHERE organization_id=? AND doc=? AND version<? AND id IN (' +
        old.map(() => '?').join(',') +
        ')',
      id,
      v,
      ...old.map((x) => x.id),
    ).run();
    if (old.length === 40) return false;
  }
  if (doc.visibility !== 'agents') return true;
  await q(
    "UPDATE documents SET state='processing' WHERE organization_id=? AND id=? AND version=?",
    id,
    v,
  ).run();
  const parts = splitText(doc.content);
  const pos = (await q(
    "SELECT count(*) n FROM chunks WHERE organization_id=? AND doc=? AND version=? AND state='ready'",
    id,
    v,
  ).first<{ n: number }>())!.n;
  const texts = parts.slice(pos, pos + 4);
  if (texts.length) {
    const ids = await Promise.all(texts.map((_, i) => hash(JSON.stringify([o, id, v, pos + i, embedModel]))));
    const digests = await Promise.all(texts.map(hash));
    // Record deterministic ids before contacting Vectorize so a crash cannot hide the cleanup keys.
    await batch(
      e,
      texts.map((text, i) =>
        q(
          `INSERT OR IGNORE INTO chunks(organization_id,id,doc,version,pos,content,hash,model,state)
 SELECT ?1,?2,?3,?4,?5,?6,?7,?8,'pending' WHERE EXISTS(SELECT 1 FROM documents WHERE organization_id=?1 AND id=?3 AND version=?4 AND visibility='agents')`,
          ids[i],
          id,
          v,
          pos + i,
          text,
          digests[i],
          remote ? embedModel : 'lexical-local',
        ),
      ),
    );
    const live = () =>
      q(
        "SELECT id FROM documents WHERE organization_id=? AND id=? AND version=? AND visibility='agents'",
        id,
        v,
      ).first();
    if (!(await live())) return true;
    if (store) {
      const vectors = await new Embeddings(e, o).batchEmbed(texts);
      if (!(await live())) return true;
      await store.upsert(
        vectors.map((values, i) => ({ id: ids[i], values, metadata: { base: doc.category } })),
      );
    }
    await q(
      "UPDATE chunks SET state='ready' WHERE organization_id=? AND doc=? AND version=? AND state='pending' AND pos>=? AND pos<?",
      id,
      v,
      pos,
      pos + texts.length,
    ).run();
    if (!(await live())) {
      await store?.delete(ids);
      return true;
    }
    if (pos + texts.length < parts.length) return false;
  }
  if (store) {
    const ids = (
      await q('SELECT id FROM chunks WHERE organization_id=? AND doc=? AND version=?', id, v).all<{
        id: string;
      }>()
    ).results.map((x) => x.id);
    const found = new Set((await deadline(e.VECTOR!.getByIds(ids))).map((row) => row.id));
    if (ids.length !== parts.length || ids.some((id) => !found.has(id))) throw new Fault('busy');
  }
  await q(
    "UPDATE documents SET state='ready' WHERE organization_id=? AND id=? AND version=? AND visibility='agents'",
    id,
    v,
  ).run();
  return true;
}
export type Source = { id: string; title: string; text: string; version: number; doc: string; score: number };
const terms = (s: string) =>
  words(intent(s)).filter(
    (w) =>
      ![
        'clinica', 'dias', 'podem', 'dizer', 'vosso', 'vossos', 'estao', 'posso', 'visitar',
        'qual',
        'quais',
        'onde',
        'quando',
        'voces',
        'quero',
        'saber',
        'sobre',
        'quanto',
        'custa',
        'como',
        'funciona',
      ].includes(w),
  );
export async function search(e: Env, o: string, bases: string[], input: string): Promise<Source[]> {
  if (!bases.length) return [];
  const q = query(e, o),
    tokens = [
      ...new Set([...terms(input), ...(normalize(input).match(/\b[a-z]{1,6}[-_]?[0-9]{2,}\b/g) ?? [])]),
    ].slice(0, 8);
  const sources: Source[] = [];
  if (bases.includes('FAQ')) {
    const faq = (
      await q('SELECT id,question,answer FROM knowledge_items WHERE organization_id=? LIMIT 100').all<{
        id: string;
        question: string;
        answer: string;
      }>()
    ).results;
    for (const f of faq)
      if (clean(f.question + f.answer) && tokens.length && tokens.every((t) => terms(f.question).includes(t)))
        sources.push({ id: f.id, title: f.question, text: f.answer, doc: 'FAQ', version: 1, score: 2 });
  }
  const hits = new Map<string, number>();
  if (
    e.MODE !== 'local' &&
    e.VECTOR &&
    (await q("SELECT id FROM documents WHERE organization_id=? AND state='ready' LIMIT 1").first())
  ) {
    try {
      const [vector] = await new Embeddings(e, o).batchEmbed([input.slice(0, 500)]);
      await q(
        "INSERT INTO operations(organization_id,day,queries) VALUES(?,date('now'),1) ON CONFLICT(organization_id,day) DO UPDATE SET queries=queries+1",
      ).run();
      for (const m of await new Index(e.VECTOR, o).search(vector, bases))
        if (m.score >= 0.68) hits.set(m.id, m.score);
    } catch {
      /* only scoped lexical fallback */
    }
  }
  const filter = bases.map(() => '?').join(',');
  const ids = [...hits.keys()];
  const prefixes = new Set(tokens.slice(0, 6).map(t => t.slice(0, 3)));
  if (tokens.includes('horario')) prefixes.add('funcionamento');
  if (tokens.includes('servicos')) prefixes.add('tratamento');
  const predicates = [
    ...(ids.length ? ['c.id IN (' + ids.map(() => '?').join(',') + ')'] : []),
    ...[...prefixes].map(() => 'instr(lower(c.content||d.title),?)>0'),
  ];
  if (!predicates.length) return sources.slice(0, 6);
  const rows = (
    await q(
      `SELECT c.id,c.doc,c.version,c.content text,d.title,d.content document FROM chunks c JOIN documents d ON d.organization_id=c.organization_id AND d.id=c.doc AND d.version=c.version
 WHERE c.organization_id=? AND c.state='ready' AND d.state='ready' AND d.visibility='agents' AND d.category IN (${filter}) AND (${predicates.join(' OR ')}) ${ids.length ? 'ORDER BY c.id IN (' + ids.map(() => '?').join(',') + ') DESC' : ''} LIMIT 40`,
      ...bases,
      ...ids,
      ...prefixes,
      ...ids,
    ).all<Source & { document: string }>()
  ).results;
  const seen = new Set<string>();
  const parsed = new Map<string, string[]>();
  const hours = tokens.includes('horario') && !normalize(input).includes('fora');
  for (const { document, ...row } of rows) {
    if (!clean(row.title)) continue;
    if (!parsed.has(row.doc)) parsed.set(row.doc, sections(document));
    for (const text of parsed.get(row.doc)!) {
      const key = row.doc + '\n' + text;
      if (seen.has(key)) continue;
      const body = intent(text);
      const heading = text.split('\n').filter(line => line.startsWith('#')).at(-1) || '';
      const matches = tokens.filter(t => body.includes(t)).length;
      const lexical = matches / Math.max(1, tokens.length);
      const semantic = text.split('\n').some(line => !line.startsWith('#') && row.text.includes(line))
        ? hits.get(row.id) || 0 : 0;
      const table = hours && schedule(text).length > 0;
      if (hours && !table && /fora (do |de )?horario/.test(body)) continue;
      if (!semantic && !table && lexical < 0.5) continue;
      if (!semantic && !matches) continue;
      const score = Math.max(lexical, semantic) + (table ? 2 : 0) +
        (tokens.some(t => intent(heading).includes(t)) ? 0.1 : 0);
      sources.push({ ...row, score, text });
      seen.add(key);
    }
  }
  return sources.sort((a, b) => b.score - a.score).slice(0, 6);
}
