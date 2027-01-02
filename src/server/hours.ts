import { query, type Env } from './core';
import { normalize, type Source } from './knowledge';
import { clean, describeSchedule, schedule } from './rag';

const days = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo', 'feriado'];
const dayName = (s: string) =>
  normalize(s)
    .replace(/-feira/g, '')
    .replace(/s$/, '');
const range =
  /^(?:das? )?(\d{1,2})(?:h(\d{2})?|:(\d{2}))\s*(?:[-–—]|as|ate)\s*(\d{1,2})(?:h(\d{2})?|:(\d{2}))(.*)$/;

// Deliberately exclude appointment requests, named services and compound questions.
export function openingQuestion(input: string) {
  const text = normalize(input)
    .trim()
    .replace(/[?!.]+$/, '')
    .replace(/,? por favor$/, '');
  return /^(?:(?:qual|quais)(?: e| sao)? |(?:pode dizer|quero saber) )?(?:o |os )?(?:vosso |vossos )?(?:horarios?(?: de (?:atendimento|funcionamento|abertura))?(?: da clinica)?|a que horas (?:abrem|fecham|atendem)(?: e fecham)?|quando (?:estao abertos|abrem|fecham|atendem))(?: (?:ao |aos |no |nos |na |nas )?(?:sabados?|domingos?|feriados?|segunda|terca|quarta|quinta|sexta))?$/.test(
    text,
  );
}

function valueKey(value: string) {
  const text = normalize(value)
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '')
    .trim();
  const match = range.exec(text);
  if (!match)
    return /^(?:(?:estamos |esta )?(?:encerrad[oa]s?|fechad[oa]s?)|nao (?:atendemos(?: sem confirmacao)?|abre|abrimos)|(?:apenas )?mediante confirmacao)$/.test(
      text,
    )
      ? text
      : null;
  const [, h, m, c, end, n, d, rest] = match;
  const minutes = Number(m || c || 0),
    last = Number(n || d || 0);
  const start = Number(h) * 60 + minutes,
    finish = Number(end) * 60 + last;
  if (minutes >= 60 || last >= 60 || finish > 1440 || start >= finish) return null;
  if (
    rest &&
    !/^[, ]+(?:apenas |somente )?(?:mediante confirmacao|com marcacao previa|por marcacao|sem marcacao)$/.test(
      rest,
    )
  )
    return null;
  return start + '-' + finish + rest;
}

function entries(rows: string[][]) {
  const entries = new Map<string, string>();
  for (const [label, ...values] of rows) {
    const [from, to, ...more] = dayName(label)
      .replace(/^de /, '')
      .split(/ (?:a|ate) /);
    const start = days.indexOf(from),
      end = to ? days.indexOf(to) : start;
    const key = valueKey(values.join(', '));
    if (!key || start < 0 || end < start || more.length || values.some((v) => !v)) return null;
    for (const day of days.slice(start, end + 1)) {
      if (entries.has(day)) return null;
      entries.set(day, key);
    }
  }
  return entries;
}

type Found = { source: Source; answer: string; values: Map<string, string> };
type Result = Found | 'schedule_ambiguous' | 'search_empty';

// Read current D1 documents, independent of embedding scores and chunk boundaries.
export async function openingHours(e: Env, o: string, bases: string[], question: string): Promise<Result> {
  if (!bases.length) return 'search_empty';
  const q = query(e, o);
  const limit = Number(e.MAX_DOCS || 30);
  const docs = (
    await q(
      `SELECT d.id doc,d.title,d.version,d.content text,
    (SELECT c.id FROM chunks c WHERE c.organization_id=d.organization_id AND c.doc=d.id AND c.version=d.version AND c.state='ready' ORDER BY c.pos LIMIT 1) id
    FROM documents d WHERE d.organization_id=? AND d.state='ready' AND d.visibility='agents'
    AND d.category IN (${bases.map(() => '?').join(',')}) ORDER BY d.id LIMIT ?`,
      ...bases,
      limit + 1,
    ).all<Source>()
  ).results;
  if (docs.length > limit) return 'schedule_ambiguous';
  const faq = bases.includes('FAQ')
    ? (
        await q(
          "SELECT id,question title,answer text,'FAQ' doc,1 version FROM knowledge_items WHERE organization_id=? ORDER BY id LIMIT 101",
        ).all<Source>()
      ).results
    : [];
  if (faq.length > 100) return 'schedule_ambiguous';
  let found: Found | undefined;
  const plain: Source[] = [];
  const excluded = /\b(?:entregas?|visitas?|aulas?|turnos?|recolhas?|consultas?|agendamentos?|marcacoes?)\b/;
  for (const row of [...docs, ...faq]) {
    if (!row.id || !clean(row.title)) continue;
    const lines = row.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let heading = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('#')) heading = line;
      const context = normalize(heading + ' ' + row.title);
      if (
        row.doc !== 'FAQ' &&
        !line.includes('|') &&
        !excluded.test(context) &&
        clean(line + heading) &&
        /\b\d{1,2}(?:h\d{0,2}|:\d\d)\b/i.test(line) &&
        (/\b(?:horarios?|atendimento|funcionamento)\b/.test(context) || /^de segunda a sexta/i.test(line))
      ) {
        plain.push({ ...row, text: line });
      }
      if (!line.includes('|') || !/\b(?:dias?|semana|periodo)\b/.test(normalize(line))) continue;
      if (!/\b(?:hora|horas|horarios?|atendimento|funcionamento|abertura)\b/.test(normalize(line))) continue;
      if (excluded.test(context + ' ' + normalize(line))) continue;
      const start = i;
      while (lines[i + 1]?.includes('|')) i++;
      const table = lines.slice(start, i + 1).join('\n');
      if (!clean(table + heading) || table.length > 1500 || !clean(row.doc === 'FAQ' ? row.text : ''))
        return 'schedule_ambiguous';
      // Never omit a qualification outside the cells when rendering only the table.
      const note = normalize(lines[i + 1] || '');
      if (
        !note.startsWith('#') &&
        /^(?:[*_(]|nota|exceto|excepto|salvo|apenas|mediante|nao |sem |feriados?|sabados?|domingos?)/.test(
          note,
        )
      )
        return 'schedule_ambiguous';
      const rows = schedule(table);
      const values = entries(rows);
      const answer = describeSchedule(question, [table]);
      if (!answer || !values || rows.length !== i - start - 1) return 'schedule_ambiguous';
      if (
        found &&
        (values.size !== found.values.size ||
          [...values].some(([day, key]) => found!.values.get(day) !== key))
      )
        return 'schedule_ambiguous';
      const source = {
        ...row,
        score: 3,
        text: row.doc === 'FAQ' ? row.text : [heading, table].filter(Boolean).join('\n'),
      };
      found ??= { source, answer, values };
    }
    if (row.doc === 'FAQ' && openingQuestion(row.title) && !row.text.includes('|') && clean(row.text))
      plain.push(row);
  }
  const requested = days.find((day) => new RegExp('\\b' + day + 's?\\b').test(normalize(question)));
  for (const row of plain) {
    const parts =
      /^(?:atendemos |funcionamos )?(?:(de segunda a sexta|segunda a sexta|sabado|domingo|feriados?)[, ]+)?(.*)$/.exec(
        normalize(row.text).trim(),
      )!;
    if (!parts[1] && requested) continue;
    const generic = valueKey(parts[2]);
    if (!generic) return 'schedule_ambiguous';
    const values = parts[1] ? entries([[parts[1], parts[2]]]) : new Map([['general', generic]]);
    if (!values) return 'schedule_ambiguous';
    if (found) {
      if (!parts[1] && !found.values.has('general')) {
        if (!days.slice(0, 5).every((day) => found!.values.get(day) === generic)) return 'schedule_ambiguous';
      } else if ([...values].some(([day, key]) => found!.values.get(day) !== key))
        return 'schedule_ambiguous';
    } else if (!requested || values.has(requested)) {
      found = { source: { ...row, score: 2 }, answer: row.text, values };
    }
  }
  if (!found) return 'search_empty';
  if (
    requested
      ? !found.values.has(requested)
      : !found.values.has('general') && !days.slice(0, 5).every((day) => found!.values.has(day))
  )
    return 'schedule_ambiguous';
  return found;
}
