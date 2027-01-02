import { useFeed } from './live';
import { ContactPanel } from './studio';
import { MessageBar } from './whatsapp';
import { DrawerForm, SearchField, Select, Badge } from './components/ui/patterns';
import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { Info, CheckCheck, Check, ArrowLeft, X, Search, MessagesSquare } from 'lucide-react';
import { Button, Avatar, api, modes, type Context, type Mode } from './ui';
type Chat = {
  channelName: string;
  archivedAt: number | null;
  sendBlocked: number;
  name: string;
  id: string;
  snippet: string;
  revision: number;
  version: number;
  preference: Mode;
  transport: 'unknown' | 'failed' | null;
  handoff: string | null;
  diagnostic: string | null;
  updated: number;
  mode: Mode;
  unread: number;
  cursor: number;
};
type Message = {
  id: string;
  created: number;
  author: string;
  status: string;
  body: string;
  cursor: number;
  job?: string;
  due?: number;
  metaCode?: number;
};
type Detail = {
  identity: string;
  name: string;
  agent: string;
  owner?: string;
  active: number;
  total: number;
  created: number;
};
const status: Record<string, string> = {
  thinking: 'A pensar',
  action_pending: 'A validar',
  retrieving: 'A consultar fontes',
  pending: 'Pendente',
  ready: 'Em fila',
  working: 'A processar',
  prepared: 'Resposta preparada',
  sending: 'A enviar',
  accepted: 'Aceite pelo fornecedor',
  sent: 'Enviada',
  received: 'Recebida',
  read: 'Lida',
  delivered: 'Entregue',
  failed: 'Falha',
  unknown: 'Resultado incerto • verificar',
  retry: 'Nova tentativa agendada',
  cancelled: 'Cancelada',
  handoff: 'Transferida',
};
const reasons: Record<string, string> = {
  requested: 'O cliente pediu atendimento humano',
  escalation: 'O pedido requer a intervenção da equipa',
  approval: 'Confirmação sujeita a aprovação humana',
  coverage: 'Sem resposta na base de conhecimento',
  search_empty: 'Pesquisa sem resultados na base autorizada',
  model_rejected: 'Resposta do modelo rejeitada na validação',
  schedule_ambiguous: 'Horário incompleto ou contraditório',
  provider: 'Fornecedor de IA indisponível',
  quota: 'Limite atingido',
  permission: 'Perfil inactivo, fora de horário ou sem permissão',
  media: 'Formato de mensagem não suportado',
  processing: 'Tempo de processamento esgotado',
  conflict: 'Confirmação ou reserva desactualizada',
  timeout: 'Tempo de resposta esgotado',
};
function metaCode(c: Chat) {
  try {
    return JSON.parse(c.diagnostic || '{}')?.metaCode;
  } catch {
    return null;
  }
}
const time = (t: number) =>
  new Date(t * 1000).toLocaleTimeString('pt-PT', {
    hour: '2-digit',
    minute: '2-digit',
  });
function JobState({ message: m }: { message: Message }) {
  const active = ['working', 'thinking', 'action_pending', 'retrieving', 'prepared', 'sending'].includes(
    m.job || '',
  );
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!active || !m.due) return;
    const until = m.due * 1000;
    const timer = window.setTimeout(() => tick(Date.now()), Math.max(0, until - Date.now() + 5));
    return () => clearTimeout(timer);
  }, [active, m.due]);
  if (!m.job || m.job === m.status || m.job === 'accepted') return null;
  if (active && m.due && m.due * 1000 <= now)
    return <> · {m.job === 'sending' ? 'Entrega por verificar' : 'A aguardar recuperação'}</>;
  if (m.author === 'contact' && ['unknown', 'failed'].includes(m.job))
    return <> · {m.job === 'unknown' ? 'Entrega da resposta incerta' : 'Falha no envio da resposta'}</>;
  return status[m.job] ? <> · {status[m.job]}</> : null;
}
export function Inbox({
  org,
  run,
  revision,
  local,
}: Context & {
  revision: number;
}) {
  const [channels, setChannels] = useState<{ id: string; name: string }[]>([]);
  const [channel, setChannel] = useState('');
  useEffect(() => {
    run(async () => setChannels(await api('o/' + org.id + '/channel-list')));
  }, [org.id]);
  const base = 'o/' + org.id + '/';
  const [list, set] = useState<Chat[]>([]),
    [chat, select] = useState<Chat>(),
    [messages, history] = useState<Message[]>([]),
    [detail, open] = useState<Detail>(),
    [search, filter] = useState(''),
    [mode, change] = useState(''),
    [drafts, write] = useState<Record<string, string>>({}),
    [more, older] = useState(false),
    [moreChats, next] = useState(false),
    [loading, pending] = useState(true);
  const scroll = useRef<HTMLDivElement>(null),
    infoButton = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDialogElement>(null),
    request = useRef(0),
    current = useRef(''),
    sequence = useRef(0);
  const loaded = useRef<Chat[]>([]),
    timeline = useRef<Message[]>([]),
    params = useRef({ channel: '', mode: '', search: '' });
  const selectedChat = useRef<Chat | undefined>(undefined);
  const lastRead = useRef(new Map<string, number>()),
    view = useRef(0);
  const anchor = useRef<{ id: string; offset: number; top: number } | null>(null);
  const [unseen, flag] = useState(false);
  const pinned = () => {
    const el = scroll.current;
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 50;
  };
  function remember() {
    const el = scroll.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const node = Array.from(el.querySelectorAll<HTMLElement>('[data-message]')).find(
      (n) => n.getBoundingClientRect().bottom > top,
    );
    anchor.current = node
      ? { id: node.dataset.message!, offset: node.getBoundingClientRect().top - top, top: el.scrollTop }
      : null;
  }
  async function mark() {
    const id = current.current;
    if (
      !id ||
      !scroll.current?.getClientRects().length ||
      document.visibilityState !== 'visible' ||
      !pinned()
    )
      return;
    const last = timeline.current.findLast((x) => x.author === 'contact');
    if (!last || !selectedChat.current?.unread || (lastRead.current.get(id) || 0) >= last.cursor) return;
    lastRead.current.set(id, last.cursor);
    try {
      const { changed } = await api<{ changed: boolean }>(base + 'read', { id, cursor: last.cursor });
      if (
        changed &&
        current.current === id &&
        last.cursor === timeline.current.findLast((x) => x.author === 'contact')?.cursor
      ) {
        if (selectedChat.current) selectedChat.current = { ...selectedChat.current, unread: 0 };
        loaded.current = loaded.current.map((c) => (c.id === id ? { ...c, unread: 0 } : c));
        set(loaded.current);
      }
    } catch {
      lastRead.current.delete(id);
    }
  }
  async function load(
    cursor?: number,
    term = params.current.search,
    selected = params.current.mode,
    route = params.current.channel,
  ) {
    const token = ++sequence.current,
      id = current.current;
    const reset =
      route !== params.current.channel || term !== params.current.search || selected !== params.current.mode;
    const prev = reset ? [] : loaded.current;
    if (reset) {
      params.current = { channel: route, search: term, mode: selected };
      setChannel(route);
      filter(term);
      change(selected);
      loaded.current = [];
      set([]);
      next(false);
    }
    const records = new Map((cursor ? prev : []).map((c) => [c.id, c]));
    let before = cursor,
      hasNext = false;
    do {
      const page = await api<Chat[]>(
        base +
          'chats?' +
          new URLSearchParams({
            mode: selected,
            channel: route,
            search: term,
            cursor: String(before || Number.MAX_SAFE_INTEGER),
          }),
      );
      if (token !== sequence.current) return;
      for (const row of page) records.set(row.id, row);
      before = page.at(-1)?.cursor;
      hasNext = page.length === 30;
    } while (!cursor && hasNext && before && prev.length > 30 && before > prev.at(-1)!.cursor);
    const rows = [...records.values()].sort((a, b) => b.cursor - a.cursor);
    const active = id
      ? (records.get(id) ?? (await api<Chat | null>(base + 'chat?id=' + encodeURIComponent(id))))
      : null;
    if (token !== sequence.current) return;
    params.current = { channel: route, search: term, mode: selected };
    pending(false);
    next(hasNext);
    loaded.current = rows;
    set(rows);
    if (active && current.current === id) {
      selectedChat.current = active;
      select(active);
    }
    return active;
  }
  async function read(id: string, cursor?: number) {
    const token = ++request.current;
    const previous = timeline.current;
    const records = new Map((cursor ? previous : []).map((m) => [m.id, m]));
    let before = cursor,
      hasOlder = false;
    do {
      const page = await api<Message[]>(
        base + 'history?id=' + encodeURIComponent(id) + (before ? '&cursor=' + before : ''),
      );
      if (token !== request.current || current.current !== id) return;
      for (const row of page) records.set(row.id, row);
      before = page[0]?.cursor;
      hasOlder = page.length === 40;
    } while (!cursor && hasOlder && before && previous.length && before > previous[0].cursor);
    let rows = [...records.values()].sort((a, b) => a.cursor - b.cursor);
    if (!cursor && previous.length && rows.length > 40 && rows[0].cursor < previous[0].cursor) {
      rows = rows.filter((r) => r.cursor >= previous[0].cursor);
      hasOlder = true;
    }
    if (previous.length && (cursor || !pinned())) {
      remember();
      if (rows.at(-1)?.id !== previous.at(-1)?.id) flag(true);
    } else anchor.current = null;
    older(hasOlder);
    timeline.current = rows;
    history(rows);
    return true;
  }
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const a = anchor.current;
    if (a) {
      const node = Array.from(el.querySelectorAll<HTMLElement>('[data-message]')).find(
        (n) => n.dataset.message === a.id,
      );
      el.scrollTop = node
        ? el.scrollTop + node.getBoundingClientRect().top - el.getBoundingClientRect().top - a.offset
        : a.top;
    } else el.scrollTop = el.scrollHeight;
    anchor.current = null;
    if (pinned()) {
      flag(false);
      void mark();
    }
  }, [messages]);
  async function sync(force = false) {
    const id = current.current;
    const active = await load();
    if (id && id === current.current && active) {
      if (force || view.current !== active.revision || !timeline.current.length) {
        const applied = await read(id);
        if (applied && current.current === id) view.current = active.revision;
      }
      if (detail && current.current === id) {
        const d = await api<Detail>(base + 'details?id=' + id);
        if (current.current === id) open((prev) => (prev ? d : undefined));
      }
      await mark();
    }
  }
  const online = useFeed(org.id, () => sync(), true);
  useEffect(() => {
    run(() => sync(true));
  }, [revision]);
  useEffect(
    () => () => {
      sequence.current++;
      request.current++;
      current.current = '';
    },
    [],
  );

  useEffect(() => {
    const dialog = panel.current;
    if (!dialog || !detail) return;
    if (matchMedia('(max-width: 1100px)').matches) dialog.showModal();
    else {
      dialog.show();
      infoButton.current?.focus();
    }
    return () => dialog.close();
  }, [!!detail]);
  function choose(c?: Chat) {
    request.current++;
    view.current = 0;
    timeline.current = [];
    flag(false);
    anchor.current = null;
    current.current = c?.id || '';
    selectedChat.current = c;
    select(c);
    open(undefined);
    history([]);
    older(false);
    if (c)
      run(async () => {
        if (await read(c.id)) view.current = c.revision;
      });
  }
  function transition(mode: Mode) {
    if (!chat) return;
    const id = chat.id;
    run(async () => {
      await api(base + 'mode', {
        id,
        mode,
      });
      if (current.current === id) open(undefined);
      await sync(true);
    }, 'Atendimento actualizado.');
  }
  return (
    <main className={'inbox ' + (chat ? 'chosen' : '')}>
      <aside>
        <div className="filters stack">
          <div className="line">
            <div>
              <h2>Conversas</h2>
              <small>{online ? 'Em tempo real' : 'A restabelecer ligação'}</small>
            </div>
            <DrawerForm
              title="Pesquisar conversas"
              secondary
              trigger={
                <>
                  <Search />
                  Filtros
                </>
              }
              submit="Aplicar filtros"
              save={async (d) => {
                await load(undefined, d.search, d.mode, d.channel);
              }}
            >
              <label>
                Contacto
                <SearchField label="Pesquisar contactos" defaultValue={search} name="search" />
              </label>
              <label>
                Canal
                <Select name="channel" defaultValue={channel}>
                  <option value="">Todos os canais</option>
                  {channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                Atendimento
                <Select name="mode" defaultValue={mode}>
                  <option value="">Todas as conversas</option>
                  {Object.entries(modes).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </label>
            </DrawerForm>
          </div>
          {(channel || mode || search) && (
            <div className="line">
              <Badge>
                {[channels.find((c) => c.id === channel)?.name, search, modes[mode as Mode]]
                  .filter(Boolean)
                  .join(' · ')}
              </Badge>
              <Button
                onClick={() =>
                  run(async () => {
                    await load(undefined, '', '', '');
                  })
                }
              >
                Limpar
              </Button>
            </div>
          )}
        </div>
        {list.map((c) => (
          <Button
            key={c.id}
            className={'conversation ' + (c.id === chat?.id ? 'active' : '')}
            onClick={() => choose(c)}
          >
            <Avatar name={c.name} />
            <span className="min-w-0 flex-1">
              <b className="block truncate">{c.name}</b>
              <small className="block truncate">
                {c.sendBlocked || c.transport ? 'Envio bloqueado · ' : c.handoff ? 'Transferida · ' : ''}
                {c.channelName} · {c.snippet}
              </small>
            </span>
            <span>
              <small>{time(c.updated)}</small>
              {c.unread > 0 && <b className="count">{c.unread}</b>}
            </span>
          </Button>
        ))}
        {loading ? (
          <p className="p-5">A carregar…</p>
        ) : (
          !list.length && <p className="p-5">Nenhuma conversa encontrada.</p>
        )}
        {moreChats && (
          <Button
            onClick={() =>
              run(async () => {
                await load(list.at(-1)?.cursor);
              })
            }
          >
            Mais conversas
          </Button>
        )}
      </aside>
      {!chat ? (
        <div className="empty">
          <MessagesSquare />
          <h2>Seleccione uma conversa</h2>
          <p>O histórico aparecerá aqui.</p>
        </div>
      ) : (
        <section className="chat">
          <header>
            <Button className="back" title="Voltar" onClick={() => choose()}>
              <ArrowLeft />
            </Button>
            <Avatar name={chat.name} />
            <div className="min-w-0 flex-1">
              <b className="block truncate">{chat.name}</b>
              <small>
                {chat.channelName}
                {chat.archivedAt ? ' (arquivado)' : ''} · {modes[chat.mode]}
              </small>
            </div>
            <Button
              ref={infoButton}
              title="Informações do contacto"
              onClick={() => {
                if (detail) open(undefined);
                else
                  run(async () => {
                    const d = await api<Detail>(base + 'details?id=' + chat.id);
                    if (current.current === chat.id) open(d);
                  });
              }}
            >
              <Info />
            </Button>
          </header>
          <div className="actions">
            {!chat.archivedAt && (
              <>
                {chat.mode === 'human' && (
                  <Button onClick={() => transition('human')}>Assumir atendimento</Button>
                )}
                {!chat.transport && chat.mode !== 'ai' && (
                  <Button onClick={() => transition('ai')}>Devolver à IA</Button>
                )}
                {chat.mode !== 'closed' && <Button onClick={() => transition('closed')}>Encerrar</Button>}
              </>
            )}
          </div>
          {chat.transport && (
            <div className="delivery-alert" role="alert">
              <strong>{chat.transport === 'unknown' ? 'Entrega incerta' : 'Envio bloqueado'}</strong>
              <span>
                {chat.transport === 'unknown' ? (
                  'Confira a entrega no fornecedor antes de voltar a enviar. Não haverá reenvio automático.'
                ) : metaCode(chat) === 131031 ? (
                  'Meta 131031 · Conta WhatsApp Business restrita. Solicite revisão à Meta.'
                ) : metaCode(chat) === 190 ? (
                  'Meta 190 · Token inválido ou expirado. Actualize a credencial.'
                ) : metaCode(chat) === 131030 ? (
                  <>
                    Meta 131030 · Destinatário de teste não autorizado. Autorize o destinatário em WhatsApp →
                    Configuração da API no{' '}
                    <a target="_blank" rel="noopener noreferrer" href="https://developers.facebook.com/apps/">
                      painel de testes da Meta
                    </a>
                    .
                  </>
                ) : (
                  'Verifique a configuração do canal WhatsApp.'
                )}
              </span>
              <small>
                Preferência · {modes[chat.preference]} · As mensagens anteriores não serão reenviadas.
              </small>
              <Button
                disabled={!!chat.sendBlocked || !!chat.archivedAt}
                className="outlineBtn"
                onClick={() => {
                  if (
                    confirm(
                      'Já verificou a entrega e corrigiu a configuração? Só novas mensagens serão processadas.',
                    )
                  )
                    run(async () => {
                      await api(base + 'resume', { id: chat.id, version: chat.version });
                      await sync(true);
                    });
                }}
              >
                Reactivar envios
              </Button>
            </div>
          )}
          {chat.handoff && (
            <div className="delivery-alert" role="status">
              Transferida para a equipa · {reasons[chat.handoff] || 'Revisão humana necessária'}
            </div>
          )}
          <div
            className="history"
            role="log"
            ref={scroll}
            onScroll={() => {
              if (pinned()) {
                flag(false);
                void mark();
              }
            }}
          >
            {more && (
              <Button
                onClick={() =>
                  run(async () => {
                    await read(chat.id, messages[0].cursor);
                  })
                }
              >
                Histórico anterior
              </Button>
            )}
            {messages.map((m, i) => (
              <div key={m.id} data-message={m.id}>
                {(!i ||
                  new Date(messages[i - 1].created * 1000).toDateString() !==
                    new Date(m.created * 1000).toDateString()) && (
                  <div className="wa-date">{new Date(m.created * 1000).toLocaleDateString('pt-PT')}</div>
                )}
                <article className={m.author === 'contact' ? '' : 'out'} key={m.id}>
                  <div>{m.body}</div>
                  <small>
                    {m.author === 'ai' ? 'IA' : m.author === 'human' ? 'Equipa' : chat.name} ·{' '}
                    {time(m.created)} ·{' '}
                    {m.status === 'accepted' && local ? 'Aceite no simulador' : status[m.status] || m.status}
                    {m.metaCode === 131031
                      ? ' · Conta restrita (131031)'
                      : m.metaCode === 190
                        ? ' · Token inválido ou expirado (190)'
                        : m.metaCode === 131030
                          ? ' · Destinatário de teste não autorizado (131030)'
                          : ''}
                    <JobState message={m} />
                    {m.author !== 'contact' &&
                      (m.status === 'sent' ? (
                        <Check />
                      ) : ['delivered', 'read'].includes(m.status) ? (
                        <CheckCheck className={m.status === 'read' ? 'wa-read' : ''} />
                      ) : null)}
                  </small>
                </article>
              </div>
            ))}
          </div>
          {unseen && (
            <Button
              className="wa-action"
              onClick={() => {
                if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
              }}
            >
              Ver novas mensagens ↓
            </Button>
          )}
          {chat.archivedAt ? (
            <div className="composeBar">Canal arquivado · Apenas leitura</div>
          ) : chat.sendBlocked ? (
            <div className="composeBar">Só recepção · Envios bloqueados no canal {chat.channelName}</div>
          ) : chat.transport ? (
            <div className="composeBar">Envios suspensos</div>
          ) : chat.mode === 'human' ? (
            <MessageBar
              key={chat.id}
              value={drafts[chat.id] || ''}
              change={(value) => write((prev) => ({ ...prev, [chat.id]: value }))}
              send={async (body) => {
                const id = chat.id;
                await api(base + 'send', { id, body });
                run(() => sync(true));
              }}
            />
          ) : (
            <div className="composeBar">
              <span>{chat.mode === 'ai' ? 'Atendimento automático' : 'Conversa encerrada.'}</span>
              <Button className="wa-action" onClick={() => transition('human')}>
                Assumir conversa
              </Button>
            </div>
          )}
        </section>
      )}
      {detail && chat && (
        <dialog
          className="contact"
          ref={panel}
          aria-label="Detalhes do contacto"
          onCancel={() => open(undefined)}
        >
          <header>
            <h2>Contacto</h2>
            <Button
              className="ml-auto"
              title="Fechar"
              onClick={() => {
                open(undefined);
                infoButton.current?.focus();
              }}
            >
              <X />
            </Button>
          </header>
          <section className="p-5 grid gap-4">
            <Avatar name={detail.name} />
            <h2>{detail.name}</h2>
            <p>WhatsApp · {detail.identity}</p>
            <hr />
            <p>Responsável · {detail.owner || 'Sem atribuição'}</p>
            <p>
              {detail.agent} · {detail.active ? 'Activo' : 'Inactivo'}
            </p>
            <p>{modes[chat.mode]}</p>
            <hr />
            <p>
              {detail.total} mensagens desde {new Date(detail.created * 1000).toLocaleDateString('pt-PT')}
            </p>
            <ContactPanel key={chat.id + ':' + chat.revision} base={base} id={chat.id} />
          </section>
        </dialog>
      )}
    </main>
  );
}
