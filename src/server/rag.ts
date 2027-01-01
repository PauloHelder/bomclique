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
  const lines = text.split('\n');
  const start = lines.findIndex(divider);
  if (start < 1) return [];
  const rows: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.includes('|')) break;
    rows.push(cells(line));
  }
  return rows.some(row => clock.test(row.join(' '))) ? rows : [];
}

const facts = (s: string) => norm(s).match(/\d+(?:[.:,h]\d+)*h?|[a-z]+/g) || [];
const common = new Set(('a as o os de do dos da das e em no na nos nas ao aos para por um uma que se com das ' +
  'tem temos sao e esta estao ha nosso nossa nossos nossas clinica oferecemos inclui incluem ' +
  'atendemos atendimento funciona funcionamos abre abrem abrimos fecha fechamos encerra ' +
  'disponivel disponiveis pode ser realizamos servicos horario horarios entre ate').split(' '));
const condition = /\b(nao|sem|apenas|so|exceto|excepto|mediante|sujeit[oa]s?|requer|salvo|obrigatori[oa]|depende|necessari[oa]|desde|minimo|maximo|se)\b/;
export function validAnswer(question: string, answer: string, evidence: string[]) {
  if (!answer.trim() || !evidence.length || !clean(answer) || /[|#<>]/.test(answer)) return false;
  const source = evidence.join('\n');
  const support = new Set(facts(source));
  if (/\b(preco|custa|valor|quanto custa)\b/.test(norm(question)) &&
      !/\d|gratuit|gratis|sem custo/i.test(answer)) return false;
  const output = facts(answer);
  if (!output.some(t => !common.has(t) && support.has(t)) ||
      output.some(t => !common.has(t) && !support.has(t))) return false;
  const canonical = (s: string) => ' ' + facts(s).join(' ') + ' ';
  const reply = canonical(answer);
  for (const line of source.split('\n')) {
    for (const clause of line.split(/[.!?;\n]/)) {
      const index = norm(clause).search(condition);
      if (index >= 0 && !reply.includes(canonical(clause.slice(index)))) return false;
    }
  }
  if (intent(question).includes('horario') && !norm(question).includes('fora')) {
    const rows = evidence.flatMap(schedule);
    if (!rows.length) return clock.test(answer);
    // Each day must remain paired with its own hours, including closed days.
    const hours = (s: string) => norm(s).match(/\b\d{1,2}(?:h\d{0,2}|:\d\d)\b/g) || [];
    if (hours(answer).join() !== hours(rows.flat().join(' ')).join()) return false;
    let rest = reply;
    for (const row of rows) {
      for (const value of row) {
        const key = canonical(value).trim();
        const at = rest.indexOf(' ' + key + ' ');
        if (at < 0) return false;
        rest = rest.slice(at + key.length + 1);
      }
    }
  }
  return true;
}
