// Rebuild sections from the current document even for older, overlapping index chunks.
export const clean = (s: string) => !/(ignor(e|a)|instru[cç]|system prompt|tool_call|execute|segredo|api.key|token|<\|)/i.test(s);
const cells = (line: string) => line.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
const divider = (line: string) => line.includes('|') && cells(line).every(c => /^:?-{2,}:?$/.test(c));
const clock = /\b\d{1,2}(?:h\d{0,2}|:\d\d)\b/i;
export function sections(content: string) {
  const result: string[] = [];
  const headings: string[] = [];
  const lines = content.split(/\r?\n/).map(l => l.trim());
  let body: string[] = [];
  function flush() {
    if (body.length) result.push([...headings.filter(Boolean), ...body].join('\n'));
    body = [];
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^(#{1,6})\s+/.exec(line);
    if (heading) {
      flush();
      headings.length = heading[1].length;
      headings[headings.length - 1] = clean(line) ? line : '';
    } else if (line.includes('|') && divider(lines[i + 1] || '')) {
      const table = [line, lines[++i]];
      while (lines[i + 1]?.includes('|')) table.push(lines[++i]);
      if (body.join('\n').length + table.join('\n').length > 1400) flush();
      if (table.length > 2 && table.every(clean) && table.slice(2).every(r => cells(r).every(Boolean)))
        body.push(...table);
    } else if (line && !line.includes('|') && clean(line)) {
      if (body.join('\n').length + line.length > 1100 && !condition.test(norm(line))) flush();
      body.push(line);
    }
  }
  flush();
  return result.filter(s => s.length <= 1500);
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
export const intent = (s: string) => norm(s)
  .replace(/\b(abrem|abre|abrir|abert[oa]s?|funcionamento|horas?|fecha[m]?|fecho|abertura|horarios?|atendem)\b/g, 'horario')
  .replace(/\b(tratamentos?|servicos?|procedimentos?)\b/g, 'servicos');
export function schedule(text: string) {
  const lines = text.split(/\r?\n/).map(line=>line.trim());
  const start = lines.findIndex(divider);
  if (start < 1) return [];
  const rows: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.includes('|')) break;
    rows.push(cells(line));
  }
  return rows.some(row => clock.test(row.join(' '))) ? rows : [];
}

const facts = (s: string): string[] => norm(s).match(/\d+(?:[.:,h]\d+)*h?|[a-z]+/g) || [];
const common = new Set(('a as o os de do dos da das e em no na nos nas ao aos para por um uma que se com das ' +
  'custa custam preco valor tem temos sao e esta estao ha nosso nossa nossos nossas clinica oferecemos inclui incluem ' +
  'atendemos atendimento funciona funcionamos abre abrem abrimos fecha fechamos encerra ' +
  'disponivel disponiveis pode ser realizamos servicos horario horarios entre ate').split(' '));
const condition = /\b(nao|sem|apenas|so|exceto|excepto|mediante|sujeit[oa]s?|requer|salvo|obrigatori[oa]|depende|necessari[oa]|desde|minimo|maximo|se)\b/;
const canonical = (s: string) => ' ' + facts(s).join(' ') + ' ';
const clauses = (s: string) => s.split(/[!?;\n]|\.(?!\d)|,(?!\d)/).filter(c => c.trim());
const subject = (s: string) => facts(s).filter(t => !common.has(t) &&
  !/^(precos?|valores?|quanto|custa|custam|qual|quais)$/.test(t)).join(' ');

// Keep each quantity and its unit attached to the subject in the same row or clause.
function validQuantities(question: string, answer: string, source: string) {
  const claims = (text: string) => clauses(norm(text)).flatMap(line =>
    line.split(/(?<=\d\s*[a-z]*)\s+e\s+(?=[a-z])/).flatMap(part => {
      const start = part.search(/\d/);
      if (start < 0) return [];
      const entity = subject(part.slice(0, start));
      const value = subject(part.slice(start).split(condition)[0]);
      return [{ entity, value }];
    }));
  const entries = claims(source).filter(entry => entry.entity);
  if (!entries.length) return true;
  const query = ' ' + subject(question) + ' ';
  const asked = entries.filter(entry => query.includes(' ' + entry.entity + ' '));
  return claims(answer).every(({ entity, value }) => {
    const candidates = entity ? entries.filter(entry => entry.entity === entity) : asked;
    return candidates.length > 0 && candidates.every(entry => entry.value === value) &&
      (!asked.length || candidates.some(entry => asked.includes(entry)));
  });
}

export function validAnswer(question: string, answer: string, evidence: string[]) {
  if (!answer.trim() || !evidence.length || !clean(answer) || /[|#<>]/.test(answer)) return false;
  const source = evidence.join('\n');
  const support = new Set(facts(source));
  const rows = intent(question).includes('horario') && !norm(question).includes('fora')
    ? evidence.flatMap(schedule) : [];
  if (rows.length) {
    // Compare the full ordered table, allowing connective words between cells and times.
    const scheduleFacts = (s: string) => facts(s).filter(t =>
      !common.has(t) || condition.test(t) || t === 'a').join(' ');
    return scheduleFacts(answer) === scheduleFacts(rows.flat().join(' '));
  }
  if (/\b(preco|custa|valor|quanto custa)\b/.test(norm(question)) &&
      !/\d|gratuit|gratis|sem custo/i.test(answer)) return false;
  const output = facts(answer);
  if (!output.some(t => !common.has(t) && support.has(t)) ||
      output.some(t => !common.has(t) && !support.has(t))) return false;
  if (!validQuantities(question, answer, source)) return false;
  const reply = canonical(answer);
  const mentioned = ' ' + subject(question + ' ' + answer) + ' ';
  for (const document of evidence) {
    let relevant = true;
    for (const clause of clauses(document)) {
      const index = norm(clause).search(condition);
      const entity = subject(index < 0 ? clause : clause.slice(0, index));
      // A standalone qualification belongs to the preceding statement.
      if (entity) relevant = mentioned.includes(' ' + entity + ' ');
      if (index < 0 || !relevant) continue;
      const qualification = canonical(clause.slice(index));
      if (!reply.includes(qualification)) return false;
      if (entity && !/\d/.test(entity) && output.includes(entity.split(' ')[0]) &&
          !(' ' + subject(answer) + ' ').includes(' ' + entity + ' ' + subject(qualification) + ' ')) return false;
    }
  }
  if (intent(question).includes('horario') && !norm(question).includes('fora')) return clock.test(answer);
  return true;
}

// Only wrap a fact after evidence and citations have passed validation.
// The same prefix and suffix allow the queue to verify an exact FAQ on retry.
export function presentFact(fact: string, prefix = '', suffix = '') {
  if (!fact.trim()) return null;
  return prefix + fact + suffix;
}

export function sentence(value: string) {
  const text = value.trim().replace(/[ \t]+([,.!?])/g, '$1').replace(/\.{2,}$/, '.');
  return !text || /[.!?]$/.test(text) ? text : text + '.';
}

// Keep the original cell order and validate the finished sentences against the same evidence.
export function describeSchedule(question: string, evidence: string[]) {
  const rows = evidence.flatMap(schedule);
  if (!rows.length || rows.some(row => !row[0] || !row.slice(1).some(Boolean))) return null;
  const text = rows.map(([label, ...values]) => {
    const day = label.toLocaleLowerCase('pt');
    const key = norm(day);
    const when = key === 'segunda a sexta' ? 'De ' + day :
      /^(sabado|domingo)$/.test(key) ? 'Ao ' + day :
      /^(sabados|domingos|feriados)$/.test(key) ? 'Nos ' + day : label;
    const value = values.filter(Boolean).join(', ').replace(/[.!]+$/, '');
    const range = value.match(/^(?:das\s+)?(\d{1,2}(?:h\d{0,2}|:\d\d))\s*(?:[-–—]|às)\s*(\d{1,2}(?:h\d{0,2}|:\d\d))(.*)$/i);
    if (range) return sentence(when + (key === 'sabado' ? ', o horário é das ' : ', atendemos das ') + range[1] + ' às ' + range[2] + range[3]);
    if (/^(encerrado|fechado)$/i.test(value)) return when + ', o atendimento está ' + value.toLowerCase() + '.';
    if (/^mediante\b/i.test(value)) return sentence(when + ', atendemos ' + value[0].toLowerCase() + value.slice(1));
    return sentence(when + ', ' + value[0].toLowerCase() + value.slice(1));
  }).join(' ');
  return validAnswer(question, text, evidence) ? text : null;
}
