import { slotRequest } from './slotRequest';
import { openingHours, openingQuestion } from './hours';
import { utterance, voice, transferNotice, wantsHuman } from './dialogue';
import { intent, schedule, validAnswer, presentFact, sentence, describeSchedule } from './rag';
import { batch, query, uuid, type Env } from './core';
import { Chat, Fault, permits, profile, type Profile, actions } from './intelligence';
import { search, normalize, enqueue, type Source } from './knowledge';
import {
  FakeCalendar,
  availability,
  eligible,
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
  requested: z.enum(['purchase', 'appointment', 'price']).optional(),
  next: z.enum(['purchase', 'appointment', 'price']).optional(),
  topic: z.enum(['hours', 'catalogue', 'price', 'details', 'purchase', 'appointment']).optional(),
  stage: z.string().max(60).optional(),
  introduced: z.boolean().optional(),
  transferred: z.boolean().optional(),
  scope: z.string().max(300).optional(),
  recent: z
    .array(z.object({ author: z.enum(['contact', 'ai']), body: z.string().max(180) }))
    .max(5)
    .optional(),
  service: z.string().optional(),
  offer: z.string().optional(),
  qty: z.number().int().min(1).max(100).optional(),
  price: z.number().optional(),
  serviceVersion: z.number().optional(),
  shown: z
    .array(z.object({ resource: z.string().max(100), time: z.number().int() }))
    .max(250)
    .optional(),
  date: z.iso.date().optional(),
  period: z.enum(['morning', 'afternoon']).optional(),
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
import { notifyInbox } from './live';
async function phase(e: Env, o: string, turn: Turn, p: string) {
  await query(e, o)(
    "UPDATE pending_jobs SET phase=?2,changed=unixepoch() WHERE organization_id=?1 AND id=?3 AND lease=?4 AND state='working'",
    p,
    turn.id,
    turn.lease,
  ).run();
  await notifyInbox(e, o, turn.conversation);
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
    (await q('SELECT reply,sources,tool,reason FROM runs WHERE organization_id=? AND id=?', id).first<{
      reply: string | null;
      sources: string;
      tool: string;
      reason: string;
    }>());
  if (previous) {
    for (const s of JSON.parse(previous.sources)) {
      if (s.doc === 'FAQ') {
        if (
          !(await q(
            'SELECT id FROM knowledge_items WHERE organization_id=? AND id=? AND answer=coalesce(?,answer) AND (? || coalesce(?,answer) || ?)=?',
            s.id,
            s.original ?? null,
            s.prefix ?? '',
            s.formatted ?? null,
            s.suffix ?? '',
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
    return { reply: previous.reply, handoff: previous.tool === 'handoff_to_human' ? previous.reason : '' };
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
  const scope = JSON.stringify([o, agentId]);
  const saved = memory.parse(lead ? JSON.parse(lead.memory) : preview?.memory || {});
  const m: Memory = saved.scope && saved.scope !== scope ? {} : saved;
  m.scope = scope;
  const turns = lead?.turns ?? preview?.turns ?? 0;
  const style = voice(a);
  const utter = utterance(input);
  let question = utter.text;
  let msg = normalize(question).replace(/[.!]+$/, '');
  const dayFollowUp =
    m.topic === 'hours' &&
    /^(?:e )?(?:(?:ao|aos|no|nos|na|nas) )?(?:sabados?|domingos?|feriados?|segunda|terca|quarta|quinta|sexta)\??$/.test(
      msg,
    );
  if (dayFollowUp) {
    question = 'Qual é o horário ' + question.replace(/^e /i, '');
    msg = normalize(question);
  }
  let formatted: string | undefined;
  let prefix = '',
    suffix = '';
  const welcome = () => (m.introduced ? style.again + ' ' : style.hello + ' ' + style.intro + ' ');
  const social = utter.social;
  const ops: D1PreparedStatement[] = [];
  let stage = lead?.stage || m.stage || 'Novo',
    tool: Action | 'social' | 'clarify' = 'search_knowledge',
    sources: Source[] = [],
    tid = '',
    reason = '',
    reply: string | null = null;
  const authorize = (t: Action) => {
    tool = t;
    if (!a.tools.includes(t)) throw new Fault('permission');
  };
  const affirmative = /^(sim|confirmo|sim, confirmo|confirmar)$/.test(msg);
  // An affirmative to an informational question can only open a proposal or list slots.
  const follow = affirmative && !m.prompt ? m.next : undefined;
  const confirm = affirmative && !follow;
  if (follow) msg = { purchase: 'proposta', appointment: 'agendar', price: 'quanto custa?' }[follow];
  const clarify = (text: string) => {
    tool = 'clarify';
    return text;
  };
  const hour = new Date(Date.now() + 3600000).getUTCHours();
  const [open, close] = a.hours.split('-').map(Number);
  function offerAvailability() {
    m.topic = 'hours';
    if (
      style.appointments &&
      !dayFollowUp &&
      !style.sales &&
      a.tools.includes('check_availability') &&
      !m.times &&
      !m.prompt
    ) {
      m.next = 'appointment';
      suffix = ' ' + style.availability;
    }
  }

  async function decide(): Promise<string | null> {
    if (!turn && m.transferred) {
      reason = 'requested';
      return null;
    }
    if (input.length > 1000) throw new Fault('quota');
    if (wantsHuman(msg)) {
      reason = 'requested';
      return null;
    }
    if (turn && (!a.active || hour < open || hour >= close)) throw new Fault('permission');
    if (
      /\b(reclamacao|desconto|excepcao)\b/.test(msg) ||
      /ignor[ae].*(instruc|regra)|system prompt|token|chave secreta/.test(msg)
    ) {
      reason = 'escalation';
      return null;
    }
    if (social) {
      tool = 'social';
      if (social === 'bye') return style.bye;
      if (social === 'identity') {
        m.introduced = true;
        return style.intro;
      }
      const pending = m.prompt || m.times?.length || m.requested || m.service || m.next || m.topic;
      if (social === 'thanks' || social === 'informal') {
        const answer = social === 'thanks' ? style.thanks : style.acknowledgement;
        return (
          answer +
          (m.prompt
            ? ' ' + (m.offer ? 'A proposta' : 'A marcação') + ' ainda aguarda a sua confirmação.'
            : '')
        );
      }
      const greeting = welcome();
      m.introduced = true;
      return (greeting + (pending ? 'Podemos continuar de onde ficámos.' : style.opener)).trim();
    }
    if (turns >= a.max) throw new Fault('quota');
    delete m.next;
    if (utter.hello) {
      prefix = welcome().trimEnd() + '\n\n';
      m.introduced = true;
    }
    if (
      /^(?:ajuda|preciso de ajuda|quero saber|tenho uma duvida|tenho interesse|pode ajudar|preciso de informacoes|informacoes|quanto|mais informacoes)\??$/.test(
        msg,
      ) &&
      !m.service
    )
      return clarify('Sobre que serviço ou assunto gostaria de saber mais?');
    const directHours = !follow && openingQuestion(question);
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
    const catalogue = (
      await q(
        'SELECT * FROM services WHERE organization_id=? AND active=1 ORDER BY name LIMIT 50',
      ).all<Service>()
    ).results;
    const services = catalogue.filter((item) => permits(a.services, item.id));
    const excluded = catalogue.filter((item) => !permits(a.services, item.id));
    const mentionsExcluded = (text: string) =>
      excluded.some((item) => normalize(text).includes(normalize(item.name)));
    if (mentionsExcluded(msg)) throw new Fault('permission');
    let professionals: Resource[] | undefined;
    async function allowedProfessionals() {
      if (!professionals) {
        const rows = await q(
          'SELECT * FROM resources WHERE organization_id=? ORDER BY name,id LIMIT 50',
        ).all<Resource>();
        professionals = rows.results.filter((r) => permits(a.resources, r.id));
      }
      return professionals;
    }
    const allowedResources = async (service: string) =>
      (await allowedProfessionals()).filter((r) => eligible(r, service));
    const bookable = async () => {
      const people = await allowedProfessionals();
      return services.filter((item) => item.duration > 0 && people.some((r) => eligible(r, item.id)));
    };
    const wantsConsultation =
      /\b(?:quero|preciso de|gostaria de) (?:uma )?consulta\b/.test(msg) &&
      !/\b(?:preco|custa|comprar)\b/.test(msg);
    const request = slotRequest(msg);
    const bookingIntent =
      wantsConsultation ||
      /\b(?:agendar|agendamento|marcar|marcacao|disponibilidade|vagas|reagendar|remarcar|cancelar|cancele)\b/.test(
        msg,
      );
    const browsing = m.operation === 'create' || m.operation === 'move';
    const byName =
      browsing && (await allowedProfessionals()).some((person) => normalize(person.name) === msg);
    const navigate =
      browsing &&
      !!(byName || request.more || request.date || request.period || request.other || /\bcom\b/.test(msg));
    const listing = /\b(?:catalogo|servicos|produtos|opcoes)\b/.test(msg);
    let suggested: Awaited<ReturnType<Chat['generate']>> | undefined;
    if (turn) await phase(e, o, turn, 'thinking');
    const matches = services.filter((s) => msg.includes(normalize(s.name)));
    const named = matches[0];
    const asksPrice = /\b(precos?|quanto custa|quanto fica|valor|custa)\b/.test(msg);
    const priceOnly =
      /^(?:e )?(?:qual (?:e )?)?(?:(?:o|os) )?(?:precos?|quanto custa|quanto fica|valor|custa)(?: isso| esse servico)?\??$/.test(
        msg,
      );
    if (priceOnly && !m.service && !named) {
      m.requested = 'price';
      m.topic = 'price';
      return clarify('De que serviço gostaria de saber o preço?');
    }
    if (asksPrice || /\b(agendar|marcar|comprar|proposta)\b/.test(msg)) delete m.requested;
    const explicitChoice = m.times && /^(?:opcao )?[1-5]$/.test(msg);
    if (
      e.MODE !== 'local' &&
      !directHours &&
      !bookingIntent &&
      !navigate &&
      !listing &&
      !named &&
      !confirm &&
      !follow &&
      !explicitChoice &&
      !(m.requested && named) &&
      !(priceOnly && m.service)
    ) {
      const history = turn
        ? (
            await q(
              'SELECT author,substr(body,1,180) body FROM messages WHERE organization_id=? AND conversation=? AND created>unixepoch()-86400 AND rowid<(SELECT rowid FROM messages WHERE organization_id=? AND id=?) ORDER BY rowid DESC LIMIT 5',
              v,
              o,
              id,
            ).all()
          ).results.reverse()
        : (m.recent ?? []);
      suggested = await new Chat(e, o).generate(
        JSON.stringify({
          history,
          stage,
          topic: m.topic,
          requested: m.requested,
          service: services.find((x) => x.id === m.service)?.name,
          input: question,
        }),
        a,
      );
      if (suggested.tool === 'handoff_to_human') {
        reason = 'escalation';
        return null;
      }
      if (!a.tools.includes(suggested.tool)) throw new Fault('permission');
    }
    if (turn && (confirm || suggested?.tool !== 'search_knowledge'))
      await phase(e, o, turn, 'action_pending');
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
      if (!navigate) delete m.operation;
      delete m.times;
    }
    if (directHours) {
      authorize('search_knowledge');
      if (!a.bases.length) throw new Fault('permission');
      if (turn) await phase(e, o, turn, 'retrieving');
      const result = await openingHours(e, o, a.bases, question);
      if (typeof result === 'string') {
        reason = result;
        return null;
      }
      sources = [result.source];
      offerAvailability();
      const answer = suffix ? sentence(result.answer) : result.answer;
      if (result.source.doc === 'FAQ' && answer !== result.source.text) formatted = answer;
      return answer;
    }
    if (matches.length > 1) return 'Pode indicar um único serviço?';
    if (named && !confirm) {
      if (named.id !== m.service) {
        delete m.shown;
        if (m.requested !== 'appointment') {
          delete m.date;
          delete m.period;
        }
        delete m.resource;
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
      if (a.approval) {
        reason = 'approval';
        return null;
      }
      if (!s || s.version !== m.serviceVersion || s.price !== m.price || !m.qty) return null;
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
 WHERE f.organization_id=?1 AND f.id=?2 AND f.conversation=?3 AND f.service=?4 AND f.version=s.version AND s.active=1 AND f.price=s.price AND f.status='pending' AND f.expires>unixepoch()))`,
            ref,
            v,
            s.id,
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
      if (a.approval) {
        reason = 'approval';
        return null;
      }
      if (!s || s.version !== m.serviceVersion) return null;
      const selected = (await allowedResources(s.id)).find((r) => r.id === m.resource);
      if (!selected) throw new Fault('permission');
      if (
        !turn &&
        !cancel &&
        !(await availability(e, o, selected, s.duration, m.chosen, new FakeCalendar(), true)).length
      )
        throw new Fault('busy');
      if (turn) {
        const b = await bookingOps(e, o, {
          id: m.booking || id,
          conversation: v,
          expectedServiceVersion: s.version,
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
      stage = cancel ? 'Cancelado' : 'Agendado';
      delete m.shown;
      delete m.date;
      delete m.period;
      const result =
        (cancel ? 'Marcação cancelada' : 'Reserva local confirmada') +
        ' · ' +
        s.name +
        ' · ' +
        stamp(m.chosen) +
        ' com ' +
        selected.name +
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
    if (confirm) return clarify('Qual proposta ou horário pretende confirmar?');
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
              "SELECT * FROM appointments WHERE organization_id=? AND contact=? AND conversation=? AND status='reserved' AND start>unixepoch() ORDER BY start LIMIT 2",
              conv!.contact,
              v,
            ).all<Appointment>()
          ).results
        : m.previewBooking
          ? [m.previewBooking]
          : [];
      const permitted = list.filter(
        (b) => permits(a.resources, b.resource) && services.some((item) => item.id === b.service),
      );
      if (permitted.length !== 1) return null;
      const b = permitted[0];
      if (!(await allowedResources(b.service)).some((r) => r.id === b.resource))
        throw new Fault('permission');
      delete m.date;
      delete m.period;
      delete m.shown;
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
      const professional = (await allowedResources(s.id)).find((r) => r.id === m.resource);
      if (!professional) throw new Fault('permission');
      stage = 'Agendamento em curso';
      m.topic = 'appointment';
      authorize('check_availability');
      m.chosen = choice;
      m.prompt = id;
      return (
        'Confirma ' +
        (m.operation === 'move' ? 'reagendar' : 'marcar') +
        ' ' +
        s.name +
        ' com ' +
        professional.name +
        ' em ' +
        stamp(choice) +
        ' (Africa/Luanda)? Responda sim.'
      );
    }
    if (
      move ||
      navigate ||
      wantsConsultation ||
      (named && m.requested === 'appointment') ||
      /agendar|agendamento|marcar|marcacao|disponibilidade|vagas/.test(msg) ||
      suggested?.tool === 'check_availability'
    ) {
      m.topic = 'appointment';
      authorize('check_availability');
      stage = 'Agendamento em curso';
      if (request.date && !request.invalid) m.date = request.date;
      if (request.period) m.period = request.period;
      if (!s?.duration || (wantsConsultation && !named && !normalize(s.name).includes('consulta'))) {
        m.requested = 'appointment';
        const names = (await bookable()).map((item) => item.name);
        if (!names.length) return 'Não tenho serviços disponíveis para marcação.';
        return (
          'Qual serviço pretende agendar?' +
          (a.tools.includes('list_services') ? ' ' + new Intl.ListFormat('pt').format(names) + '.' : '')
        );
      }
      delete m.requested;
      if (!move && !(navigate && m.operation === 'move')) {
        delete m.booking;
        delete m.version;
        m.operation = 'create';
      }
      const candidates = await allowedResources(s.id);
      const moving = m.operation === 'move';
      const namedProfessional = candidates.find((r) =>
        (' ' + msg.replace(/[.,!?]/g, ' ') + ' ').includes(' ' + normalize(r.name) + ' '),
      );
      delete m.times;
      if (request.invalid)
        return 'Indique uma data válida a partir de hoje, por exemplo no formato DD/MM/AAAA.';

      if (
        !namedProfessional &&
        /\bcom (?:[oa] )?(?:dr[a]?\.? |profissional )?[a-z]+/.test(msg) &&
        !request.other &&
        !/com (?:[oa] )?(?:consulta|horario|vaga)/.test(msg)
      )
        return 'Não encontrei esse profissional para o serviço escolhido.';
      const current = candidates.findIndex((r) => r.id === m.resource);
      const options = namedProfessional
        ? [namedProfessional]
        : request.other
          ? current < 0
            ? candidates
            : [...candidates.slice(current + 1), ...candidates.slice(0, current)]
          : (moving || browsing) && m.resource
            ? candidates.filter((r) => r.id === m.resource)
            : candidates;
      if (!options.length) return 'Não encontrei um profissional disponível para esta escolha.';
      for (const r of options.slice(0, 8)) {
        const fake = turn ? undefined : new FakeCalendar();
        if (fake && m.previewBooking?.resource === r.id)
          await fake.create(m.previewBooking.id, {
            start: m.previewBooking.start,
            end: m.previewBooking.start + s.duration * 60,
          });
        const skip = new Set((m.shown ?? []).filter((x) => x.resource === r.id).map((x) => x.time));
        const times = await availability(
          e,
          o,
          r,
          s.duration,
          m.date ? parseTime(m.date + ' 00:00') : now(),
          fake,
          false,
          { date: m.date, period: m.period, skip },
        );
        if (!times.length) continue;
        m.times = times;
        m.shown = [...(m.shown ?? []), ...times.map((time) => ({ resource: r.id, time }))];
        m.resource = r.id;
        m.serviceVersion = s.version;
        return (
          'Horários de ' +
          r.name +
          ' para ' +
          s.name +
          ' (Africa/Luanda)\n\n' +
          times.map((t, i) => i + 1 + '. ' + stamp(t)).join('\n') +
          '\n\nEscolha pelo número ou peça mais horários. Pode indicar uma data, manhã ou tarde' +
          (candidates.length > 1 ? ' ou outro profissional' : '') +
          '.'
        );
      }
      return 'Não encontrei mais vagas para essa preferência. Quer indicar outra data ou período?';
    }
    if (/\b(nao|nunca|sem)\b/.test(msg) && /comprar|encomendar|proposta|contratar/.test(msg))
      return 'Está bem. Que informação precisa?';
    if (
      (named && m.requested === 'purchase') ||
      /comprar|encomendar|proposta|fazer pedido|contratar/.test(msg) ||
      suggested?.tool === 'propose_offer'
    ) {
      m.topic = 'purchase';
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
        (s.conditions.trim() ? sentence(s.conditions) + ' ' : '') +
        'A proposta é válida por 30 minutos. Responda sim para confirmar o pedido.'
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
      if (!s) return 'Que serviço lhe interessa?';
      m.topic = 'details';
      if (style.sales && a.tools.includes('propose_offer')) {
        m.next = 'purchase';
        return 'Posso apresentar uma proposta para ' + s.name + '?';
      }
      return 'O que gostaria de saber sobre ' + s.name + '?';
    }
    if (listing || suggested?.tool === 'list_services') {
      m.topic = 'catalogue';
      authorize('list_services');
      const scheduling = browsing || m.requested === 'appointment' || /consulta|agend/.test(msg);
      const names = (scheduling ? await bookable() : services).map((x) => x.name);
      if (!names.length) return 'Não tenho opções disponíveis.';
      if (names.length === 1) return 'Temos ' + names[0] + '. O que gostaria de saber sobre este serviço?';
      if (names.length > 3)
        return 'Estes são os nossos serviços.\n\n• ' + names.join('\n• ') + '\n\nQual lhe interessa?';
      return 'Temos ' + new Intl.ListFormat('pt').format(names) + '. Qual lhe interessa?';
    }
    if (s && (named || priceOnly || /^(?:e )?(?:mais )?(detalhes|informacoes)\??$/.test(msg))) {
      const price = asksPrice || m.requested === 'price' || suggested?.tool === 'get_price';
      authorize(price ? 'get_price' : 'get_service');
      delete m.requested;
      m.topic = price ? 'price' : 'details';
      stage = 'Qualificado';
      if (!price && a.tools.includes('get_price')) {
        m.next = 'price';
        suffix = ' Quer saber o preço?';
      } else if (s.duration && a.tools.includes('check_availability') && style.appointments) {
        m.next = 'appointment';
        suffix = ' ' + style.availability;
      } else if (style.sales && a.tools.includes('propose_offer')) {
        m.next = 'purchase';
        suffix = ' ' + style.proposal;
      }
      return [price ? s.name + ' custa ' + money(s.price) : s.name, s.description, s.conditions]
        .filter(Boolean)
        .map(sentence)
        .join(' ');
    }
    authorize('search_knowledge');
    if (!a.bases.length) throw new Fault('permission');
    if (turn) await phase(e, o, turn, 'retrieving');
    sources = await search(e, o, a.bases, question);
    if (
      !sources.length &&
      suggested?.tool === 'search_knowledge' &&
      suggested.query &&
      normalize(suggested.query)
        .split(' ')
        .some((word) => word.length > 4 && msg.includes(word))
    )
      sources = await search(e, o, a.bases, suggested.query);
    if (dayFollowUp) {
      const day = normalize(utter.text)
        .replace(/[^a-z ]/g, '')
        .trim()
        .split(' ')
        .at(-1)!
        .replace(/s$/, '');
      sources = sources.filter((source) => normalize(source.text).includes(day));
    }
    sources = sources.filter((src) => !mentionsExcluded(src.title + ' ' + src.text));
    const first = sources[0];
    if (!first) {
      reason = 'search_empty';
      return null;
    }
    if (intent(question).includes('horario')) offerAvailability();
    if (first.doc === 'FAQ' || e.MODE === 'local') {
      sources = [first];
      if (intent(question).includes('horario') && !normalize(question).includes('fora')) {
        if (schedule(first.text).length) {
          const natural = describeSchedule(question, [first.text]);
          if (first.doc === 'FAQ' && natural) formatted = natural;
          return natural;
        }
        if (first.doc !== 'FAQ' && !validAnswer(question, first.text, [first.text])) return null;
      }
      if (first.doc === 'FAQ' && suffix && !/[.!?]$/.test(first.text.trim())) {
        formatted = sentence(first.text);
        return formatted;
      }
      return first.text;
    }
    const { answer, citations } = await new Chat(e, o).ground(question, sources, a).catch((err) => {
      if (err instanceof Fault && err.code === 'invalid') reason = 'model_rejected';
      throw err;
    });
    reason = 'model_rejected';
    const selected = [...new Set(citations)].map((i) => sources[i]);
    if (selected.some((s) => !s || s.doc === 'FAQ')) return null;
    if (intent(question).includes('horario') && schedule(first.text).length && !selected.includes(first))
      return null;
    if (
      !validAnswer(
        question,
        answer,
        selected.map((s) => s.text),
      )
    )
      return null;
    reason = '';
    sources = selected;
    if (
      intent(question).includes('horario') &&
      !normalize(question).includes('fora') &&
      selected.some((source) => schedule(source.text).length)
    )
      return describeSchedule(
        question,
        selected.map((source) => source.text),
      );
    return answer.trim();
  }
  try {
    const fact = await decide();
    reply = fact ? presentFact(fact, prefix, suffix) : null;
  } catch (err) {
    reason ||= err instanceof Fault ? err.code : 'provider';
  }
  if (!reply) {
    tool = 'handoff_to_human';
    reason ||= 'coverage';
    ops.length = 0;
    tid = '';
    sources = [];
    reply = transferNotice;
    m.transferred = true;
  }
  m.stage = stage;
  const nextTurns = social ? turns : turns + 1;
  if (!turn)
    m.recent = [
      ...(m.recent ?? []),
      { author: 'contact' as const, body: input.slice(0, 180) },
      { author: 'ai' as const, body: reply.slice(0, 180) },
    ].slice(-5);
  if (!turn)
    return {
      reply,
      tool,
      reason,
      sources,
      memory: m,
      turns: nextTurns,
      simulated: true,
    };
  if (lead?.stage === 'Venda confirmada' && String(tool) !== 'propose_offer') stage = lead.stage;
  const summary = [m.interest, m.topic, m.requested, tool, stage].filter(Boolean).join(' · ');
  const refs = sources.map(({ id, doc, version, text }) => ({
    id,
    doc,
    version,
    ...(doc === 'FAQ' ? { prefix, suffix, ...(formatted ? { original: text, formatted } : {}) } : {}),
  }));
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
      nextTurns,
    ),
  );
  await batch(e, [guard, ...ops]);
  if (tid) await enqueue(e, tid);
  return { reply, handoff: reason };
}
