import { useState, useEffect } from 'react';
import { api, Button, Input, Skeleton, type Context } from './ui';
import { Card, DrawerForm, Select, Textarea, EmptyState, Badge } from './components/ui/patterns';
import './studio.css';
type Row = { id: string; name: string };
type Scope = '*' | string[];
function Picker({
  title,
  name,
  items,
  initial = [],
  allowAll = true,
}: {
  title: string;
  name: string;
  items: Row[];
  initial?: Scope;
  allowAll?: boolean;
}) {
  const [all, setAll] = useState(initial === '*');
  const [selected, setSelected] = useState<string[]>(initial === '*' ? [] : initial);
  const [query, setQuery] = useState('');
  const clean = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const visible = items.filter((item) => clean(item.name).includes(clean(query)));
  return (
    <fieldset className="scopePicker">
      <legend>{title}</legend>
      <input type="hidden" name={name} value={JSON.stringify(all ? '*' : selected)} />
      {allowAll && (
        <label className="flex! items-center">
          <input type="checkbox" checked={all} onChange={(ev) => setAll(ev.target.checked)} /> Acesso a todos,
          incluindo futuros
        </label>
      )}
      {!all && (
        <>
          <Input
            type="search"
            aria-label={'Pesquisar ' + title}
            placeholder="Pesquisar…"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
          />
          <div>
            {visible.map((item) => (
              <label key={item.id} className="flex! items-center">
                <input
                  type="checkbox"
                  checked={selected.includes(item.id)}
                  onChange={(ev) =>
                    setSelected(
                      ev.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id),
                    )
                  }
                />
                {item.name}
              </label>
            ))}
            {!visible.length && <small>Sem resultados.</small>}
          </div>
          <small>
            {selected.length ? selected.length + ' seleccionado(s)' : 'Sem selecção, sem acesso.'}
          </small>
        </>
      )}
    </fieldset>
  );
}
type Profile = Row & {
  services: Scope;
  resources: Scope;
  active: boolean;
  role: string;
  instructions: string;
  tone: string;
  businessName: string;
  personality: string;
  objectives: string;
  tools: string[];
  bases: string[];
  hours: string;
  model: string;
  max: number;
  escalation: string;
  approval: boolean;
};
type Doc = Row & {
  content: string;
  title: string;
  visibility: string;
  category: string;
  version: number;
  state: string;
  size: number;
  updated: number;
};
type Service = Row & {
  duration: number;
  description: string;
  conditions: string;
  active: number;
  price: number;
};
type Resource = Row & { rules: string; calendar: string };
type Appointment = Row & {
  service: string;
  resource: string;
  contact: string;
  item: string;
  customer: string;
  professional: string;
  version: number;
  start: number;
  status: string;
  sync: string;
};
type Data = {
  profiles: Profile[];
  categories: Row[];
  channels: (Row & { profile: string })[];
  documents: Doc[];
  services: Service[];
  resources: Resource[];
  contacts: Row[];
  appointments: Appointment[];
  leads: (Row & {
    summary: string;
    stage: string;
    booking_stage?: string;
    start?: number;
    item?: string;
    professional?: string;
    status?: string;
  })[];
  offers: (Row & {
    customer: string;
    item: string;
    total: number;
    status: string;
    payment: string;
    qty: number;
    conditions: string;
    price: number;
    expires: number;
  })[];
  operations?: { queue_reads: number; queries: number; upserts: number };
  meter?: { calls: number; tokens: number; dimensions: number };
  provider: string;
  budget: number;
  model: string;
  key: boolean;
  google: boolean;
  embedding: string;
  jobs: (Row & {
    state: string;
    phase: string;
    reason: string;
    tool: string;
    handoff: string;
    tries: number;
    changed: number;
  })[];
  tasks: { kind: string; state: string; n: number }[];
  vectors: { n: number };
};
type Result = {
  reply: string;
  tool: string;
  reason: string;
  sources: { id: string; title: string; text: string }[];
  memory: unknown;
  turns: number;
};
function BookingOptions({ data }: { data: Data }) {
  const services = data.services.filter((item) => item.active && item.duration);
  const [chosen, setChosen] = useState(services[0]?.id ?? '');
  const professionals = data.resources.filter((r) => {
    const allowed: Scope = JSON.parse(r.rules).services ?? '*';
    return allowed === '*' || allowed.includes(chosen);
  });
  return (
    <>
      <label>
        Serviço
        <Select required name="service" value={chosen} onChange={(ev) => setChosen(ev.target.value)}>
          {options(services)}
        </Select>
      </label>
      <label>
        Profissional
        <Select required name="resource" key={chosen}>
          {options(professionals)}
        </Select>
      </label>
      {!professionals.length && <p>Sem profissionais elegíveis para este serviço.</p>}
    </>
  );
}
const stages = [
  'Novo',
  'Qualificado',
  'Agendamento em curso',
  'Agendado',
  'Atendido',
  'Cancelado',
  'Não compareceu',
  'Proposta',
  'Aguardando confirmação',
  'Venda confirmada',
  'Perdido',
];
const tools = {
  search_knowledge: 'Consultar bases',
  list_services: 'Listar serviços',
  get_service: 'Detalhes',
  get_price: 'Preços',
  update_lead: 'Qualificar',
  propose_offer: 'Propor',
  create_confirmed_order: 'Confirmar pedidos',
  check_availability: 'Ver horários',
  create_appointment: 'Marcar',
  reschedule_appointment: 'Reagendar',
  cancel_appointment: 'Cancelar marcações',
  handoff_to_human: 'Atendimento humano',
};
const labels: Record<string, string> = {
  pending: 'Pendente',
  ready: 'Pronto',
  inactive: 'Inactivo',
  processing: 'Em processamento',
  failed: 'Falhou',
  reserved: 'Reservado',
  cancelled: 'Cancelado',
  simulated: 'Simulado',
  synced: 'Sincronizado',
  local: 'Local',
  confirmed: 'Confirmado',
  expired: 'Expirado',
  done: 'Concluído',
  accepted: 'Aceite',
  unknown: 'Incerto',
  handoff: 'Intervenção humana',
};
const label = (s: string) => labels[s] || s;
const fmt = (p: number) => (p / 100).toLocaleString('pt-PT', { minimumFractionDigits: 2 }) + ' Kz';
const date = (n: number) => new Date(n * 1000 + 3600000).toISOString().slice(0, 16);
const csv = (s: string) =>
  s
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
const field = (name: string, title: string, value?: string | number, type = 'text', required = true) => (
  <label>
    {title}
    <Input type={type} name={name} required={required} defaultValue={value} />
  </label>
);
const check = (name: string, title: string, value = false) => (
  <label key={name} className="flex! items-center">
    <Input type="checkbox" name={name} defaultChecked={value} />
    {title}
  </label>
);
const options = (rows: Row[]) =>
  rows.map((x) => (
    <option key={x.id} value={x.id}>
      {x.name}
    </option>
  ));
const blank = (n: number) => !n && <EmptyState>Sem registos nesta organização.</EmptyState>;
export function Studio({ org, run, local, section }: Context & { section: string }) {
  const base = 'o/' + org.id + '/studio';
  const [data, set] = useState<Data>(),
    [failure, fail] = useState(''),
    [notice, show] = useState('');
  const [profile, pick] = useState('main'),
    [history, add] = useState<{ input: string; result: Result }[]>([]);
  const [day, choose] = useState(date(Date.now() / 1000).slice(0, 10)),
    [view, display] = useState('Lista');
  const [calendars, list] = useState<Row[]>([]),
    [editing, edit] = useState<Doc>();
  const load = async () => {
    fail('');
    set(await api<Data>(base + '?section=' + section));
  };
  useEffect(() => {
    load().catch((e) => fail(e.message));
  }, [base, section]);
  const save = async (op: string, values: object) => {
    await api(base, { ...values, op });
    await load();
  };
  if (failure)
    return (
      <p role="alert">
        {failure}
        <Button onClick={() => run(load)}>Tentar novamente</Button>
      </p>
    );
  if (!data) return <Skeleton />;
  const d = data;
  const selectProfile = (value: string) => {
    add([]);
    pick(value);
  };
  function play(search = false) {
    return (
      <Card className="stack">
        <h2>{search ? 'Pesquisar trechos' : 'Playground'}</h2>
        <p>
          {search
            ? 'Só são consultadas as bases autorizadas.'
            : 'Simulação sem envios, pedidos ou reservas reais.'}
        </p>
        <Select aria-label="Perfil" value={profile} onChange={(e) => selectProfile(e.target.value)}>
          <option value="main">Agente original</option>
          {options(d.profiles)}
        </Select>
        <div className="trial" role="log">
          {history.map(({ input, result: r }, i) => (
            <div key={i}>
              <strong>{input}</strong>
              <p style={{ whiteSpace: 'pre-wrap' }}>{r.reply}</p>
              <small>
                {r.tool === 'social'
                  ? 'Conversa'
                  : r.tool === 'clarify'
                    ? 'Esclarecimento'
                    : tools[r.tool as keyof typeof tools]}{' '}
                {r.reason}
              </small>
              {r.sources.map((s, index) => (
                <details key={s.id + index}>
                  <summary>{s.title}</summary>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{s.text}</div>
                </details>
              ))}
              {search && !r.sources.length && <p>Sem evidência.</p>}
            </div>
          ))}
        </div>
        {!search && history.at(-1)?.result.tool === 'handoff_to_human' ? (
          <p>Conversa transferida. Limpe a conversa para iniciar outra simulação.</p>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const f = event.currentTarget,
                input = String(new FormData(f).get('input'));
              const last = history.at(-1)?.result;
              run(async () => {
                const result = await api<Result>(base, {
                  op: search ? 'search' : 'preview',
                  profile,
                  input,
                  memory: last?.memory,
                  turns: last?.turns,
                });
                add([...history, { input, result }].slice(-20));
                f.reset();
              });
            }}
          >
            <Input name="input" required aria-label="Pergunta" placeholder="Escreva uma pergunta" />
            <Button className="primary">{search ? 'Pesquisar' : 'Enviar'}</Button>
          </form>
        )}
        {!!history.length && <Button onClick={() => add([])}>Limpar conversa</Button>}
      </Card>
    );
  }
  function editor(a?: Profile) {
    return (
      <DrawerForm
        title={a ? 'Editar perfil' : 'Novo perfil'}
        secondary={!!a}
        submit="Guardar"
        save={(f) =>
          save('profile', {
            ...f,
            id: a?.id,
            bases: JSON.parse(f.bases),
            services: JSON.parse(f.services),
            resources: JSON.parse(f.resources),
            tools: Object.keys(tools).filter((k) => f[k]),
            approval: !!f.approval,
            active: !!f.active,
          })
        }
      >
        {field('name', 'Nome do assistente', a?.name)}
        {field('businessName', 'Nome comercial da empresa atendida', a?.businessName, 'text', false)}
        <label>
          Papel
          <Select name="role" defaultValue={a?.role}>
            {['Atendimento', 'Vendedor', 'Agendamento', 'Personalizado'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </label>
        {field('objectives', 'Objectivos', a?.objectives, 'text', false)}
        <label>
          Instruções
          <Textarea name="instructions" defaultValue={a?.instructions} />
        </label>
        {field('personality', 'Personalidade', a?.personality, 'text', false)}
        {field('tone', 'Tom em português', a?.tone || 'cordial')}
        {field('hours', 'Horas em Luanda (00-24)', a?.hours || '00-24')}
        {field('max', 'Máximo de interacções', a?.max || 15, 'number')}
        {field('escalation', 'Quando escalar', a?.escalation, 'text', false)}
        <label>
          Modelo
          <Select name="model" defaultValue={a?.model}>
            <option value="default">Da organização</option>
            <option value="workers">Workers AI</option>
            <option value="openai">OpenAI</option>
          </Select>
        </label>
        <Picker
          title="Bases de conhecimento"
          name="bases"
          allowAll={false}
          initial={a?.bases ?? ['FAQ']}
          items={[...new Set(['FAQ', ...d.categories.map((c) => c.name), ...(a?.bases ?? [])])].map(
            (name) => ({ id: name, name }),
          )}
        />
        <Picker title="Serviços e produtos" name="services" initial={a?.services} items={d.services} />
        <Picker title="Profissionais" name="resources" initial={a?.resources} items={d.resources} />
        <h3>Permissões</h3>
        {Object.entries(tools).map(([key, title]) =>
          check(key, title, (a?.tools || ['search_knowledge', 'handoff_to_human']).includes(key)),
        )}
        {check('approval', 'Exigir intervenção humana na confirmação', a?.approval)}
        {check('active', 'Activo', a?.active)}
      </DrawerForm>
    );
  }
  function documentForm(doc?: Doc) {
    return (
      <DrawerForm
        key={doc?.id || 'new'}
        title={doc ? 'Editar texto' : 'Novo texto'}
        secondary={!!doc}
        submit="Guardar e processar"
        save={async (f) => {
          await save('document', { ...f, version: doc?.version, id: doc?.id });
          edit(undefined);
        }}
      >
        {field('title', 'Título', doc?.title)}
        {field('category', 'Categoria / base', doc?.category || 'FAQ')}
        <label>
          Visibilidade
          <Select name="visibility" defaultValue={doc?.visibility}>
            <option value="agents">Agentes autorizados</option>
            <option value="private">Privado</option>
            <option value="inactive">Inactivo</option>
          </Select>
        </label>
        <label>
          Texto ou Markdown
          <Textarea required rows={14} name="content" maxLength={32000} defaultValue={doc?.content} />
        </label>
      </DrawerForm>
    );
  }
  function item(s?: Service) {
    return (
      <DrawerForm
        title={s ? 'Editar serviço' : 'Novo serviço'}
        secondary={!!s}
        submit="Guardar"
        save={(f) => {
          if (!/^\d+([.,]\d{1,2})?$/.test(f.price)) throw Error('Verifique o preço.');
          const [k, c = ''] = f.price.split(/[.,]/);
          return save('service', {
            ...f,
            id: s?.id,
            price: Number(k) * 100 + Number(c.padEnd(2, '0')),
            duration: Number(f.duration),
            active: !!f.active,
          });
        }}
      >
        {field('name', 'Serviço ou produto', s?.name)}
        {field('price', 'Preço em Kz', s ? s.price / 100 : undefined)}
        {field('duration', 'Minutos em múltiplos de 15 (0 para produtos)', s?.duration ?? 30, 'number')}
        <label>
          Descrição
          <Textarea name="description" defaultValue={s?.description} />
        </label>
        <label>
          Condições
          <Textarea name="conditions" defaultValue={s?.conditions} />
        </label>
        {check('active', 'Disponível', s ? !!s.active : true)}
      </DrawerForm>
    );
  }
  const calendarsTest = async () => {
    const r = await api<{ items: { id: string; summary: string }[] }>(base, { op: 'calendars' });
    list(r.items.map((i) => ({ id: i.id, name: i.summary })));
    show(r.items.length + ' calendário(s) disponíveis');
  };
  function resource(r?: Resource) {
    const a = r
      ? JSON.parse(r.rules)
      : { days: [1, 2, 3, 4, 5], open: 8, close: 18, pause: 12, lead: 60, buffer: 0, holidays: [] };
    return (
      <DrawerForm
        title={r ? 'Editar agenda' : 'Novo profissional'}
        secondary={!!r}
        submit="Guardar"
        save={(f) =>
          save('resource', {
            id: r?.id,
            name: f.name,
            calendar: f.calendar,
            rules: {
              services: JSON.parse(f.services),
              days: csv(f.days).map(Number),
              open: +f.open,
              close: +f.close,
              pause: +f.pause,
              lead: +f.lead,
              buffer: +f.buffer,
              holidays: csv(f.holidays),
            },
          })
        }
      >
        {field('name', 'Nome', r?.name)}
        <Picker
          title="Serviços prestados"
          name="services"
          initial={a.services}
          items={d.services.filter((item) => item.duration > 0)}
        />
        {field('days', 'Dias (domingo 0, sábado 6)', a.days.join(','))}
        {field('open', 'Abertura', a.open, 'number')}
        {field('close', 'Fecho', a.close, 'number')}
        {field('pause', 'Pausa de uma hora a partir de (-1 sem pausa)', a.pause, 'number')}
        {field('lead', 'Antecedência em minutos', a.lead, 'number')}
        {field('buffer', 'Margem em minutos (múltiplo de 15)', a.buffer, 'number')}
        {field(
          'holidays',
          'Indisponibilidades AAAA-MM-DD separadas por vírgula',
          a.holidays.join(','),
          'text',
          false,
        )}
        <label>
          Calendário
          <Select name="calendar" defaultValue={r?.calendar}>
            <option value="">Só D1</option>
            {r?.calendar && !calendars.some((c) => c.id === r.calendar) && (
              <option value={r.calendar}>Actual</option>
            )}
            {options(calendars)}
          </Select>
        </label>
        <Button type="button" onClick={() => run(calendarsTest)}>
          Consultar calendários
        </Button>
      </DrawerForm>
    );
  }
  function booking(a?: Appointment) {
    const id = a?.id || crypto.randomUUID();
    return (
      <DrawerForm
        title={a ? 'Reagendar' : 'Nova marcação'}
        secondary={!!a}
        submit="Reservar"
        save={(f) =>
          save('booking', {
            ...f,
            id,
            version: a?.version || 0,
            contact: a?.contact || f.contact,
            resource: f.resource,
            service: a?.service || f.service,
          })
        }
      >
        {a && (
          <label>
            Profissional
            <Select name="resource" defaultValue={a.resource} required>
              {options(
                d.resources.filter((r) => {
                  const services: Scope = JSON.parse(r.rules).services ?? '*';
                  return services === '*' || services.includes(a.service);
                }),
              )}
            </Select>
          </label>
        )}
        {!a && (
          <>
            <label>
              Contacto
              <Select name="contact" required>
                {options(d.contacts)}
              </Select>
            </label>
            <BookingOptions data={d} />
          </>
        )}
        <label>
          Data e hora em Luanda
          <Input
            required
            name="when"
            type="datetime-local"
            step={900}
            defaultValue={a ? date(a.start) : undefined}
          />
        </label>
      </DrawerForm>
    );
  }

  const days = Array.from({ length: view === 'Dia' ? 1 : 7 }, (_, i) =>
    new Date(Date.parse(day || '2000-01-01') + i * 86400000).toISOString().slice(0, 10),
  );
  function card(a: Appointment) {
    return (
      <article key={a.id} className="card stack">
        <strong>
          {date(a.start).replace('T', ' ')} · {a.customer}
        </strong>
        <span>
          {a.item} · {a.professional}
        </span>
        <small>
          {label(a.status)} · {label(a.sync)}
        </small>
        {a.sync === 'failed' && (
          <Button onClick={() => run(() => save('sync', a))}>Repetir sincronização</Button>
        )}
        {a.status === 'reserved' && (
          <div className="flex flex-wrap">
            {booking(a)}
            <Button
              onClick={() => {
                if (confirm('Cancelar esta marcação?'))
                  run(() => save('booking', { ...a, cancel: true, when: date(a.start) }));
              }}
            >
              Cancelar
            </Button>
          </div>
        )}
      </article>
    );
  }
  return (
    <div className="studio stack">
      {notice && <p role="status">{notice}</p>}
      {section === 'profiles' && (
        <div className="settings">
          <Card className="stack">
            <div className="line">
              <h2>Perfis e canais</h2>
              {editor()}
            </div>
            {d.channels.map((c) => (
              <label key={c.id}>
                Canal {c.name}
                <Select
                  value={c.profile || 'main'}
                  onChange={(ev) => {
                    const id = ev.target.value;
                    run(() => save('assign', { channel: c.id, id }));
                  }}
                >
                  <option value="main">Agente original</option>
                  {options(d.profiles.filter((a) => a.active || a.id === c.profile))}
                </Select>
              </label>
            ))}
            {d.profiles.map((a) => (
              <div className="line" key={a.id}>
                <div>
                  <b>{a.name}</b>
                  <p>
                    {a.role} · {a.active ? 'Activo' : 'Inactivo'}
                  </p>
                </div>
                {editor(a)}
              </div>
            ))}
          </Card>
          {play()}
        </div>
      )}
      {section === 'documents' && (
        <>
          <div className="line">
            <p>Texto e Markdown · até 32 000 caracteres por documento</p>
            {documentForm()}
          </div>
          {play(true)}
          {blank(d.documents.length)}
          <div className="tiles">
            {d.documents.map((x) => {
              const action = async (visibility: string) => {
                const doc = await api<Doc>(base, { op: 'read', id: x.id });
                if (doc.version !== x.version) throw Error('Actualize os dados.');
                await save('document', { ...doc, visibility });
              };
              return (
                <Card key={x.id} className="stack">
                  <div className="line">
                    <h2>{x.title}</h2>
                    <Badge active={x.state === 'ready'}>{label(x.state)}</Badge>
                  </div>
                  <p>
                    {x.category} ·{' '}
                    {x.visibility === 'private'
                      ? 'Privado'
                      : x.visibility === 'inactive'
                        ? 'Inactivo'
                        : 'Agentes'}{' '}
                    · v{x.version} · {x.size} caracteres · {date(x.updated).slice(0, 10)}
                  </p>
                  <div className="flex flex-wrap">
                    {editing?.id === x.id ? (
                      documentForm(editing)
                    ) : (
                      <Button
                        onClick={() => run(async () => edit(await api(base, { op: 'read', id: x.id })))}
                      >
                        Carregar para editar
                      </Button>
                    )}
                    <Button
                      onClick={() => run(() => action(x.visibility === 'inactive' ? 'agents' : x.visibility))}
                    >
                      {x.visibility === 'inactive' ? 'Activar' : 'Reprocessar'}
                    </Button>
                    {x.visibility !== 'inactive' && (
                      <Button onClick={() => run(() => action('inactive'))}>Desactivar</Button>
                    )}
                    <Button
                      className="error"
                      onClick={() => {
                        if (confirm('Eliminar o texto?')) run(() => action('deleted'));
                      }}
                    >
                      Eliminar
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      )}
      {section === 'services' && (
        <>
          <div className="line">
            <p>Catálogo em kwanzas</p>
            {item()}
          </div>
          {blank(d.services.length)}
          <div className="tiles">
            {d.services.map((s) => (
              <Card key={s.id} className="stack">
                <div className="line">
                  <h2>{s.name}</h2>
                  <Badge active={!!s.active}>{s.active ? 'Disponível' : 'Inactivo'}</Badge>
                </div>
                <strong>
                  {fmt(s.price)} · {s.duration} min
                </strong>
                <p>{s.description}</p>
                <small>{s.conditions}</small>
                {item(s)}
              </Card>
            ))}
          </div>
        </>
      )}
      {section === 'pipeline' && (
        <>
          <div className="board">
            {stages.map((stage) => (
              <section key={stage}>
                <h3>{stage}</h3>
                {d.leads
                  .filter((l) => l.stage === stage)
                  .map((l) => (
                    <Card key={l.id} className="stack">
                      <strong>{l.name}</strong>
                      <p>{l.summary}</p>
                      {l.start && (
                        <p>
                          {l.booking_stage} · {l.item} com {l.professional}
                          <br />
                          {date(l.start).replace('T', ' ')} (Luanda)
                        </p>
                      )}
                      {stage === 'Venda confirmada' && l.status === 'reserved' && (
                        <Select
                          aria-label="Estado da marcação"
                          value={l.booking_stage}
                          onChange={(ev) => {
                            const next = ev.target.value;
                            run(() => save('stage', { id: l.id, stage: next }));
                          }}
                        >
                          {['Agendado', 'Atendido', 'Não compareceu'].map((value) => (
                            <option key={value}>{value}</option>
                          ))}
                        </Select>
                      )}
                      {stage !== 'Venda confirmada' && (
                        <Select
                          aria-label="Etapa"
                          value={stage}
                          onChange={(ev) => {
                            const next = ev.target.value;
                            run(() => save('stage', { id: l.id, stage: next }));
                          }}
                        >
                          {stages
                            .filter(
                              (s) =>
                                s !== 'Venda confirmada' &&
                                (s === 'Cancelado'
                                  ? l.status === 'cancelled'
                                  : ['Agendado', 'Atendido', 'Não compareceu'].includes(s)
                                    ? l.status === 'reserved'
                                    : true),
                            )
                            .map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                        </Select>
                      )}
                    </Card>
                  ))}
              </section>
            ))}
          </div>
          <h2>Propostas e pedidos</h2>
          {blank(d.offers.length)}
          <div className="tiles">
            {d.offers.map((f) => (
              <Card key={f.id} className="stack">
                <b>
                  {f.customer} · {f.id.slice(0, 8)}
                </b>
                <p>
                  {f.qty} × {f.item} · {fmt(f.total)}
                </p>
                <small>{f.conditions}</small>
                <Badge active={!!f.payment}>
                  {f.payment
                    ? 'Pagamento pendente'
                    : f.status === 'pending' && f.expires < Date.now() / 1000
                      ? 'Expirado'
                      : label(f.status)}
                </Badge>
              </Card>
            ))}
          </div>
        </>
      )}
      {section === 'agenda' && (
        <>
          <div className="flex flex-wrap gap-2">
            {resource()}
            {booking()}
          </div>
          {d.resources.map((r) => (
            <div className="line" key={r.id}>
              <b>
                {r.name} · {r.calendar ? 'Calendar' : 'D1'}
              </b>
              {resource(r)}
            </div>
          ))}
          <div className="flex gap-2 flex-wrap items-center">
            <strong>Africa/Luanda</strong>
            {['Lista', 'Dia', 'Semana'].map((s) => (
              <Button key={s} className={view === s ? 'primary' : ''} onClick={() => display(s)}>
                {s}
              </Button>
            ))}
            {view !== 'Lista' && (
              <Input
                type="date"
                aria-label="Dia inicial"
                value={day}
                onChange={(ev) => choose(ev.target.value)}
              />
            )}
          </div>
          {view === 'Lista' ? (
            <div className="tiles">
              {blank(d.appointments.length)}
              {d.appointments.map(card)}
            </div>
          ) : (
            <div className="board">
              {days.map((s) => (
                <section key={s}>
                  <h3>{s}</h3>
                  {d.appointments
                    .filter((a) => date(a.start).startsWith(s))
                    .reverse()
                    .map(card)}
                </section>
              ))}
            </div>
          )}
        </>
      )}
      {section === 'integrations' && (
        <div className="settings">
          <Card className="stack">
            <h2>Integrações IA</h2>
            <p>{local ? 'Simulação local' : d.model}</p>
            <p>{d.embedding}</p>
            <strong>
              {d.meter?.calls || 0} / {d.budget} operações hoje
            </strong>
            <small>OpenAI · {d.key ? '•••• configurada' : 'Sem chave'}</small>
            <DrawerForm
              title="Configurar IA"
              submit="Guardar"
              save={(f) => save('configure', { ...f, key: f.key || undefined })}
            >
              <label>
                Provedor
                <Select name="provider" defaultValue={d.provider}>
                  <option value="workers">Workers AI</option>
                  <option value="openai">OpenAI · chave própria</option>
                </Select>
              </label>
              {field('budget', 'Operações por dia', d.budget, 'number')}
              <label>
                Substituir chave OpenAI
                <Input name="key" autoComplete="new-password" type="password" />
              </label>
            </DrawerForm>
            {d.key && (
              <Button
                onClick={() =>
                  run(() => save('configure', { provider: 'workers', budget: d.budget, revoke: true }))
                }
              >
                Remover chave
              </Button>
            )}
            <Button
              onClick={() =>
                run(async () => show((await api<{ status: string }>(base, { op: 'probe' })).status))
              }
            >
              Testar ligação IA
            </Button>
          </Card>
          <Card className="stack">
            <h2>Google Calendar</h2>
            <p>{local ? 'Simulador local' : d.google ? 'Ligado' : 'Desligado'}</p>
            {!local && (
              <Button
                className="primary"
                onClick={() =>
                  run(async () => {
                    location.assign((await api<{ url: string }>(base, { op: 'connect' })).url);
                  })
                }
              >
                Autorizar Google
              </Button>
            )}
            {(local || d.google) && <Button onClick={() => run(calendarsTest)}>Testar acesso</Button>}
            {d.google && <Button onClick={() => run(() => save('disconnect', {}))}>Revogar acesso</Button>}
          </Card>
        </div>
      )}
      {section === 'diagnostics' && (
        <>
          <Card className="stack">
            <h2>Consumo de hoje</h2>
            <p>
              {d.meter?.calls || 0} operações IA · {d.meter?.tokens || 0} tokens reportados ·{' '}
              {d.meter?.dimensions || 0} dimensões calculadas · {d.vectors.n} trechos prontos
            </p>
            <p>
              {d.operations?.queue_reads || 0} execuções de fila · {d.operations?.queries || 0} pesquisas
              Vectorize · {d.operations?.upserts || 0} vectores indexados
            </p>
            {d.tasks.map((t) => (
              <p key={t.kind + t.state}>
                {t.kind} · {label(t.state)} · {t.n}
              </p>
            ))}
          </Card>
          <h2>Execuções recentes</h2>
          {blank(d.jobs.length)}
          {d.jobs.map((j) => (
            <Card key={j.id}>
              <b>
                {j.id.slice(0, 8)} · {label(j.phase || j.state)}
              </b>
              <p>
                {j.changed && date(j.changed)} · {j.tool} · Tentativas {j.tries}
              </p>
              <small>{j.handoff || j.reason}</small>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
export function ContactPanel({ base, id }: { base: string; id: string }) {
  const [data, set] = useState<{
    lead?: { stage: string; summary: string };
    sales: { item: string; total: number; status: string }[];
    appointments: Appointment[];
    runs: { agent: string; tool: string; sources: string; reason: string }[];
  }>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    api<NonNullable<typeof data>>(base + 'context?id=' + id)
      .then(set)
      .catch(() => fail(true));
  }, [id, base]);
  if (!data) return failed ? <p>Contexto indisponível.</p> : <Skeleton />;
  return (
    <>
      <h3>{data.lead?.stage || 'Histórico'}</h3>
      <p>{data.lead?.summary}</p>
      {data.sales.map((s, i) => (
        <p key={i}>
          {s.item} · {fmt(s.total)} · {label(s.status)}
        </p>
      ))}
      {data.appointments.map((a, i) => (
        <p key={i}>
          {date(a.start)} · {label(a.status)} · {label(a.sync)}
        </p>
      ))}
      {data.runs.map((r, i) => (
        <small key={i}>
          {r.agent.slice(0, 8)} · {r.tool} · {r.reason}{' '}
          {JSON.parse(r.sources)
            .map((s: { doc: string; version: number }) => s.doc.slice(0, 8) + ' v' + s.version)
            .join(', ')}
        </small>
      ))}
    </>
  );
}
