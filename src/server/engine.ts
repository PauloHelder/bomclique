import { intent, schedule, validAnswer } from './rag';
import { batch, query, uuid, type Env } from './core';
import { Chat, Fault, profile, type Profile, actions } from './intelligence';
import { search, normalize, enqueue, type Source } from './knowledge';
import {
  FakeCalendar,
  availability,
  bookingOps,
  now,
  stamp,
  parseTime,
  type Resource,
  type Appointment,
} from './calendar';
import { z } from 'zod';
export type Service = {
  id: string;
  name: string;
  price: number;
  description: string;
  conditions: string;
  duration: number;
  version: number;
  active: number;
};
type Action = (typeof actions)[number];
type Turn = { id: string; conversation: string; version: number; lease: string };
const memory = z.object({
  previewBooking: z
    .object({
      id: z.uuid(),
      start: z.number(),
      resource: z.string(),
      service: z.string(),
      version: z.number(),
    })
    .optional(),
  requested: z.enum(['purchase', 'appointment']).optional(),
  service: z.string().optional(),
  offer: z.string().optional(),
  qty: z.number().int().min(1).max(100).optional(),
  price: z.number().optional(),
  serviceVersion: z.number().optional(),
  times: z.array(z.number()).max(5).optional(),
  resource: z.string().optional(),
  booking: z.string().optional(),
  version: z.number().optional(),
  operation: z.enum(['create', 'move', 'cancel']).optional(),
  chosen: z.number().optional(),
  prompt: z.string().optional(),
  interest: z.string().max(120).optional(),
  name: z.string().max(100).optional(),
  need: z.string().max(160).optional(),
  consent: z.boolean().optional(),
});
type Memory = z.infer<typeof memory>;
const money = (n: number) => (n / 100).toLocaleString('pt-PT', { minimumFractionDigits: 2 }) + ' Kz';
export async function agent(e: Env, o: string, channel: string, pick?: string) {
  const q = query(e, o);
  const row =
    pick && pick !== 'main'
      ? await q('SELECT id,config FROM profiles WHERE organization_id=? AND id=?', pick).first<{
          id: string;
          config: string;
        }>()
      : pick === 'main'
        ? null
        : await q(
            'SELECT p.id,p.config FROM profiles p JOIN assignments a ON a.organization_id=p.organization_id AND p.id=a.profile WHERE a.organization_id=? AND a.id=?',
            channel,
          ).first<{ id: string; config: string }>();
  if (row) return { id: row.id, a: profile.parse(JSON.parse(row.config)) };
  if (pick && pick !== 'main') throw new Fault('permission');
  const main = await q('SELECT * FROM agents WHERE organization_id=?').first<{
    name: string;
    active: number;
    instructions: string;
  }>();
  if (!main) throw new Fault('config');
  return { id: 'main', a: profile.parse({ ...main, active: !!main.active }) };
}
import {notifyInbox} from './live'
async function phase(e: Env, o: string, turn: Turn, p: string) {
  await query(e, o)(
    "UPDATE pending_jobs SET phase=?2,changed=unixepoch() WHERE organization_id=?1 AND id=?3 AND lease=?4 AND state='working'",
    p,
    turn.id,
    turn.lease,
  ).run();
  await notifyInbox(e,o,turn.conversation)
}
export async function respond(
  e: Env,
  o: string,
  input: string,
  turn?: Turn,
  preview?: { profile: string; memory?: unknown; turns?: number },
) {
  const q = query(e, o),
    v = turn?.conversation || '',
    id = turn?.id || uuid();
  const previous =
    turn &&
    (await q('SELECT reply,sources FROM runs WHERE organization_id=? AND id=?', id).first<{
      reply: string | null;
      sources: string;
    }>());
  if (previous) {
    for (const s of JSON.parse(previous.sources)) {
      if (s.doc === 'FAQ') {
        if (
          !(await q(
            'SELECT id FROM knowledge_items WHERE organization_id=? AND id=? AND answer=?',
            s.id,
            previous.reply,
          ).first())
        )
          return { reply: null };
        continue;
      }
      if (
        !(await q(
          "SELECT id FROM documents WHERE organization_id=? AND id=? AND version=? AND state='ready'",
          s.doc,
          s.version,
        ).first())
      )
        return { reply: null };
    }
    return { reply: previous.reply };
  }
  const conv = turn
    ? await q(
        "SELECT contact,channel FROM conversations WHERE organization_id=? AND id=? AND version=? AND mode='ai' AND last_in>unixepoch()-86400",
        v,
        turn.version,
      ).first<{ contact: string; channel: string }>()
    : null;
  if (turn && !conv) throw new Fault('conflict');
  const { id: agentId, a } = await agent(e, o, conv?.channel || 'main', preview?.profile);
  const lead =
    turn &&
    (await q('SELECT * FROM leads WHERE organization_id=? AND id=? AND updated>unixepoch()-604800', v).first<{
      memory: string;
      turns: number;
      stage: string;
      summary: string;
    }>());
  const m = memory.parse(lead ? JSON.parse(lead.memory) : preview?.memory || {});
  const turns = lead?.turns ?? preview?.turns ?? 0;
  const msg = normalize(input.trim()).replace(/[.!]+$/, '');
  const ops: D1PreparedStatement[] = [];
  let stage = lead?.stage || 'Novo',
    tool: Action = 'search_knowledge',
    sources: Source[] = [],
    tid = '',
    reason = '',
    reply: string | null = null;
  const authorize = (t: Action) => {
    tool = t;
    if (!a.tools.includes(t)) throw new Fault('permission');
  };
  const confirm = /^(sim|confirmo|sim, confirmo|confirmar)$/.test(msg);
  const hour = new Date(Date.now() + 3600000).getUTCHours();
  const [open, close] = a.hours.split('-').map(Number);
  async function decide(): Promise<string | null> {
    if (turn && (!a.active || hour < open || hour >= close)) throw new Fault('permission');
    if (turns >= a.max || input.length > 1000) throw new Fault('quota');
    if (
      /\b(humano|atendente|operador|reclamacao|desconto|excepcao)\b/.test(msg) ||
      /ignor[ae].*(instruc|regra)|system prompt|token|chave secreta/.test(msg)
    )
      return null;
    if (confirm && m.prompt && turn) {
      const prior = await q(
        `SELECT r.acknowledged FROM runs r JOIN pending_jobs j ON j.organization_id=r.organization_id AND j.id=r.id
 JOIN messages x ON x.organization_id=j.organization_id AND x.id=j.id
 WHERE r.organization_id=? AND r.id=? AND j.state='accepted' AND j.conversation=? AND j.version=? AND r.acknowledged<(SELECT rowid FROM messages WHERE organization_id=x.organization_id AND id=?)`,
        m.prompt,
        v,
        turn.version,
        id,
      ).first<{ acknowledged: number }>();
      if (!prior?.acknowledged) throw new Fault('conflict');
    }
    const services = (
      await q(
        'SELECT * FROM services WHERE organization_id=? AND active=1 ORDER BY name LIMIT 50',
      ).all<Service>()
    ).results;
    let suggested: Awaited<ReturnType<Chat['generate']>> | undefined;
    if (turn) await phase(e, o, turn, 'thinking');
    if (e.MODE !== 'local' && !confirm) {
      const history = turn
        ? (
            await q(
              'SELECT author,substr(body,1,180) body FROM messages WHERE organization_id=? AND conversation=? AND created>unixepoch()-86400 ORDER BY rowid DESC LIMIT 5',
              v,
            ).all()
          ).results.reverse()
        : [];
      suggested = await new Chat(e, o).generate(
        JSON.stringify({ history, summary: lead?.summary, input }),
        a,
      );
      if (suggested.tool === 'handoff_to_human') return null;
      if (!a.tools.includes(suggested.tool)) throw new Fault('permission');
    }
    if (turn && (confirm || suggested?.tool !== 'search_knowledge'))
      await phase(e, o, turn, 'action_pending');
    const matches = services.filter((s) => msg.includes(normalize(s.name)));

    const named = matches[0];
    if (!confirm && m.prompt) {
      if (m.offer)
        ops.push(
          q(
            "UPDATE offers SET status='expired' WHERE organization_id=? AND id=? AND conversation=? AND status='pending'",
            m.offer,
            v,
          ),
        );
      if (stage === 'Aguardando confirmação') stage = 'Qualificado';
      delete m.prompt;
      delete m.offer;
      delete m.chosen;
      delete m.operation;
      delete m.times;
    }
    if (matches.length > 1) return 'Pode indicar um único serviço?';
    if (named && !confirm) {
      if (named.id !== m.service) {
        delete m.times;
        delete m.operation;
        delete m.booking;
        delete m.version;
      }
      m.service = named.id;
      if (a.tools.includes('update_lead')) m.interest = named.name;
    }
    let s = services.find((x) => x.id === m.service);
    if (confirm && m.offer && m.prompt) {
      authorize('create_confirmed_order');
      if (a.approval || !s || s.version !== m.serviceVersion || s.price !== m.price || !m.qty) return null;
      const ref = m.offer;
      if (turn) {
        const check = await q(
          "SELECT id FROM offers WHERE organization_id=? AND id=? AND conversation=? AND status='pending' AND expires>unixepoch() AND total=? AND version=?",
          ref,
          v,
          s.price * m.qty,
          s.version,
        ).first();
        if (!check) throw new Fault('conflict');
        ops.push(
          q(
            `INSERT INTO orders(organization_id,id,offer) VALUES(?1,?2,(SELECT f.id FROM offers f JOIN services s ON s.organization_id=f.organization_id AND s.id=f.service
 WHERE f.organization_id=?1 AND f.id=?2 AND f.conversation=?3 AND f.version=s.version AND s.active=1 AND f.price=s.price AND f.status='pending' AND f.expires>unixepoch()))`,
            ref,
            v,
          ),
          q("UPDATE offers SET status='confirmed' WHERE organization_id=? AND id=?", ref),
        );
      }
      stage = 'Venda confirmada';
      delete m.offer;
      delete m.prompt;
      return (
        'Pedido ' +
        ref.slice(0, 8) +
        ' confirmado. ' +
        m.qty +
        ' × ' +
        s.name +
        ' · ' +
        money(s.price * m.qty) +
        '. Pagamento pendente.'
      );
    }
    if (confirm && m.operation && m.prompt && m.chosen && m.resource && m.service) {
      const cancel = m.operation === 'cancel';
      authorize(
        cancel
          ? 'cancel_appointment'
          : m.operation === 'move'
            ? 'reschedule_appointment'
            : 'create_appointment',
      );
      if (!s || s.version !== m.serviceVersion || a.approval) return null;
      if (turn) {
        const b = await bookingOps(e, o, {
          id: m.booking || id,
          resource: m.resource,
          service: m.service,
          contact: conv!.contact,
          start: m.chosen,
          version: m.version || 0,
          cancel,
        });
        ops.push(...b.ops);
        tid = b.tid;
      }
      if (!turn)
        m.previewBooking = cancel
          ? undefined
          : {
              id: m.booking || id,
              service: m.service,
              resource: m.resource,
              start: m.chosen,
              version: (m.version || 0) + 1,
            };
      const result =
        (cancel ? 'Marcação cancelada' : 'Reserva local confirmada') +
        ' · ' +
        s.name +
        ' · ' +
        stamp(m.chosen) +
        ' (Luanda).' +
        (tid ? ' Sincronização pendente.' : '');
      delete m.prompt;
      delete m.operation;
      delete m.times;
      delete m.chosen;
      delete m.booking;
      delete m.version;
      return result;
    }
    if (confirm) return 'Qual proposta ou horário pretende confirmar?';
    if (/^(nao|desistir)$/.test(msg)) {
      stage = 'Perdido';
      return 'Está bem. Posso ajudar com outra opção?';
    }
    const move = /reagend|remarc|mudar (a )?marcacao/.test(msg),
      cancel = /cancelar|cancele/.test(msg);
    const choice = m.times && /^(?:opcao )?[1-5]$/.test(msg) ? m.times[Number(msg.at(-1)) - 1] : undefined;
    if (move || cancel) {
      authorize(cancel ? 'cancel_appointment' : 'reschedule_appointment');
      const list = turn
        ? (
            await q(
              "SELECT * FROM appointments WHERE organization_id=? AND contact=? AND status='reserved' AND start>unixepoch() ORDER BY start LIMIT 2",
              conv!.contact,
            ).all<Appointment>()
          ).results
        : m.previewBooking
          ? [m.previewBooking]
          : [];
      if (list.length !== 1) return null;
      const b = list[0];
      m.resource = b.resource;
      m.booking = b.id;
      m.version = b.version;
      m.service = b.service;
      s = services.find((x) => x.id === b.service);
      m.operation = cancel ? 'cancel' : 'move';
      if (cancel && s) {
        m.serviceVersion = s.version;
        m.chosen = b.start;
        m.prompt = id;
        return 'Cancelar ' + s.name + ' em ' + stamp(b.start) + ' (Luanda)? Responda sim para confirmar.';
      }
    }
    if (choice && s && m.operation) {
      authorize('check_availability');
      m.chosen = choice;
      m.prompt = id;
      return (
        'Confirma ' +
        (m.operation === 'move' ? 'reagendar' : 'marcar') +
        ' ' +
        s.name +
        ' em ' +
        stamp(choice) +
        ' (Africa/Luanda)? Responda sim.'
      );
    }
    if (
      move ||
      (named && m.requested === 'appointment') ||
      /agendar|marcar|marcacao|disponibilidade|vagas/.test(msg) ||
      suggested?.tool === 'check_availability'
    ) {
      authorize('check_availability');
      if (!s?.duration) {
        m.requested = 'appointment';
        return 'Qual serviço pretende agendar?';
      }
      delete m.requested;
      if (!move) {
        delete m.booking;
        delete m.version;
        m.operation = 'create';
      }
      const resources = (
        await q('SELECT * FROM resources WHERE organization_id=? ORDER BY name LIMIT 8').all<Resource>()
      ).results;
      const date = msg.match(/\d{4}-\d\d-\d\d/)?.[0];
      for (const r of resources) {
        if (move && r.id !== m.resource) continue;
        const fake = turn ? undefined : new FakeCalendar();
        if (fake && m.previewBooking)
          await fake.create(m.previewBooking.id, {
            start: m.previewBooking.start,
            end: m.previewBooking.start + s.duration * 60,
          });
        const times = await availability(
          e,
          o,
          r,
          s.duration,
          date ? parseTime(date + ' 00:00') : now(),
          fake,
        );
        if (!times.length) continue;
        m.times = times;
        m.resource = r.id;
        m.serviceVersion = s.version;
        return (
          'Horários de ' +
          r.name +
          ' em Luanda. Escolha pelo número.\n' +
          times.map((t, i) => i + 1 + '. ' + stamp(t)).join('\n')
        );
      }
      return 'Não encontrei horários livres. Quer tentar outra data?';
    }
    if (/\b(nao|nunca|sem)\b/.test(msg) && /comprar|encomendar|proposta|contratar/.test(msg))
      return 'Está bem. Que informação precisa?';
    if (
      (named && m.requested === 'purchase') ||
      /comprar|encomendar|proposta|fazer pedido|contratar/.test(msg) ||
      suggested?.tool === 'propose_offer'
    ) {
      authorize('propose_offer');
      if (!s) {
        m.requested = 'purchase';
        return 'Para qual serviço pretende uma proposta?';
      }
      delete m.requested;
      const amounts = msg.replace(/\d{4}-\d\d-\d\d/g, '').match(/\d+/g) || [];
      if (amounts.length > 1 || /\d[.,]\d|-\d|duas|dois|tres/.test(msg))
        return 'Indique uma quantidade em algarismos e o serviço.';
      const qty = Number(amounts[0] || 1);
      if (suggested?.tool === 'propose_offer' && suggested.quantity !== qty)
        return 'Indique o serviço e a quantidade em algarismos.';
      if (qty < 1 || qty > 100) return null;
      m.offer = id;
      m.prompt = id;
      m.qty = qty;
      m.price = s.price;
      m.serviceVersion = s.version;
      stage = 'Aguardando confirmação';
      ops.push(
        q(
          "UPDATE offers SET status='expired' WHERE organization_id=? AND conversation=? AND status='pending'",
          v,
        ),
        q(
          "INSERT INTO offers(organization_id,id,conversation,service,version,item,qty,price,conditions,total,expires,status) VALUES(?,?,?,?,?,?,?,?,?,?,unixepoch()+1800,'pending')",
          id,
          v,
          s.id,
          s.version,
          s.name,
          qty,
          s.price,
          s.conditions,
          s.price * qty,
        ),
      );
      return (
        qty +
        ' × ' +
        s.name +
        ' a ' +
        money(s.price) +
        ' cada. Total ' +
        money(s.price * qty) +
        '. ' +
        s.conditions +
        ' Válida por 30 minutos. Responda sim para confirmar o pedido.'
      );
    }
    if (/meu nome e|chamo-me|preciso de|autorizo|interesse/.test(msg)) {
      authorize('update_lead');
      if (/meu nome e|chamo-me/.test(msg))
        m.name = input
          .split(/meu nome [eé]|chamo-me/i)
          .at(-1)
          ?.trim()
          .slice(0, 100);
      if (msg.startsWith('autorizo ')) m.consent = true;
      if (msg.includes('preciso de')) m.need = input.slice(0, 160);
      stage = 'Qualificado';
      return s
        ? 'Posso apresentar uma proposta para ' + s.name + '? Peça uma proposta para continuar.'
        : 'Que serviço lhe interessa?';
    }
    if (services.length && (/catalogo|servicos|produtos|opcoes/.test(msg) || suggested?.tool === 'list_services')) {
      authorize('list_services');
      return services.length
        ? 'Temos ' + services.map((x) => x.name).join(', ') + '. Qual lhe interessa?'
        : null;
    }
    if (s && (named || /preco|quanto|valor|custa|detalhes/.test(msg) || suggested?.tool === 'get_price')) {
      authorize(
        /preco|quanto|valor|custa/.test(msg) || suggested?.tool === 'get_price' ? 'get_price' : 'get_service',
      );
      stage = 'Qualificado';
      return (
        s.name +
        ' · ' +
        (tool === 'get_price' ? money(s.price) + ' · ' : '') +
        s.description +
        ' ' +
        s.conditions
      );
    }
    if (/^(ola|bom dia|boa tarde|boa noite|oi)$/.test(msg))
      return 'Olá! Sou ' + a.name + '. Em que posso ajudar?';
    authorize('search_knowledge');
    if (turn) await phase(e, o, turn, 'retrieving');
    sources = await search(e, o, a.bases, input);
    if (
      !sources.length &&
      suggested?.tool === 'search_knowledge' &&
      suggested.query &&
      normalize(suggested.query)
        .split(' ')
        .some((word) => word.length > 4 && msg.includes(word))
    )
      sources = await search(e, o, a.bases, suggested.query);
    const first = sources[0];
    if (!first) return null;
    if (first.doc === 'FAQ' || e.MODE === 'local') {
      sources = [first];
      if (first.doc === 'FAQ') return first.text;
      if (intent(input).includes('horario')) {
        const rows = schedule(first.text);
        if (rows.length) return 'Atendemos ' + rows.map(row => row.join(' ')).join('; ') + '.';
        if (!validAnswer(input, first.text, [first.text])) return null;
      }
      return first.text;
    }
    const { answer, citations } = await new Chat(e, o).ground(input, sources, a);
    const selected = [...new Set(citations)].map(i => sources[i]);
    if (selected.some(s => !s || s.doc === 'FAQ')) return null;
    if (intent(input).includes('horario') && schedule(first.text).length && !selected.includes(first))
      return null;
    if (!validAnswer(input, answer, selected.map(s => s.text))) return null;
    sources = selected;
    return answer.trim();
  }
  try {
    reply = await decide();
  } catch (err) {
    reason = err instanceof Fault ? err.code : 'provider';
  }
  if (!reply) {
    tool = 'handoff_to_human';
    reason ||= 'coverage';
    ops.length = 0;
    tid = '';
  }
  if (!turn)
    return {
      reply: reply || 'Transferir para atendimento humano.',
      tool,
      reason,
      sources,
      memory: m,
      turns: turns + 1,
      simulated: true,
    };
  if (lead?.stage === 'Venda confirmada' && String(tool) !== 'propose_offer') stage = lead.stage;
  const summary = [m.interest, tool, stage].filter(Boolean).join(' · ');
  const refs = sources.map(({ id, doc, version }) => ({ id, doc, version }));
  const guard = q(
    `INSERT INTO runs(organization_id,id,conversation,agent,tool,sources,reply,reason,valid)
 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,EXISTS(SELECT 1 FROM conversations c JOIN pending_jobs j ON j.organization_id=c.organization_id AND j.conversation=c.id
 WHERE c.organization_id=?1 AND c.id=?3 AND c.mode='ai' AND c.transport IS NULL AND c.version=?9 AND c.last_in>unixepoch()-86400 AND j.id=?2 AND j.lease=?10 AND j.state='working'))`,
    id,
    v,
    agentId,
    tool,
    JSON.stringify(refs),
    reply,
    reason,
    turn.version,
    turn.lease,
  );
  ops.push(
    q(
      `INSERT INTO leads(organization_id,id,stage,summary,memory,turns) VALUES(?,?,?,?,?,?)
 ON CONFLICT(organization_id,id) DO UPDATE SET stage=excluded.stage,summary=excluded.summary,memory=excluded.memory,updated=unixepoch(),turns=excluded.turns`,
      v,
      stage,
      summary,
      JSON.stringify(m),
      turns + 1,
    ),
  );
  await batch(e, [guard, ...ops]);
  if (tid) await enqueue(e, tid);
  return { reply };
}
