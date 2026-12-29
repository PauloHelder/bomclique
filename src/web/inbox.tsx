import {ContactPanel} from './studio'
import {MessageBar} from './whatsapp'
import {DrawerForm, SearchField, Select, Badge} from './components/ui/patterns'
import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { Info, CheckCheck, Check, ArrowLeft, X, Search, MessagesSquare } from 'lucide-react';
import { Button, Avatar, api, modes, type Context, type Mode } from './ui';
type Chat = {
  name: string;
  id: string;
  snippet: string;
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
  thinking:"A pensar", action_pending:"A validar",retrieving:"A consultar fontes",
  pending: 'Pendente',
  ready: 'Em fila',
  working: 'Em processamento',
  sending: 'A enviar',
  accepted: 'Aceite',
  sent: 'Enviada',
  received: 'Recebida',
  read: 'Lida',
  delivered: 'Entregue',
  failed: 'Falha',
  unknown: 'Resultado incerto • verificar',
  retry: 'Nova tentativa agendada',
  cancelled: 'Cancelada',
  handoff: 'Transferida'
};
const time = (t: number) => new Date(t * 1000).toLocaleTimeString('pt-PT', {
  hour: '2-digit',
  minute: '2-digit'
});
export function Inbox({
  org,
  run,
  revision
}: Context & {
  revision: number;
}) {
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
    position = useRef<number | null>(null),
    request = useRef(0),
    current = useRef(''),
    sequence = useRef(0);
  async function load(cursor?: number, term = search, selected = mode) {
    const token = ++sequence.current;
    const rows = await api<Chat[]>(base + 'chats?' + new URLSearchParams({
      mode:selected,
      search: term,
      cursor: String(cursor || Number.MAX_SAFE_INTEGER)
    }));
    if (token !== sequence.current) return;
    pending(false);
    next(rows.length === 30);
    set(prev => cursor ? [...prev, ...rows] : rows);
    select(prev => rows.find(r => r.id === prev?.id) ?? prev);
  }
  async function read(id: string, cursor?: number) {
    const token = ++request.current;
    const rows = await api<Message[]>(base + 'history?id=' + id + (cursor ? '&cursor=' + cursor : ''));
    if (token !== request.current || current.current !== id) return;
    const el = scroll.current;
    position.current = cursor && el ? el.scrollHeight - el.scrollTop : null;
    older(rows.length === 40);
    history(prev => cursor ? [...rows, ...prev] : rows);
    set(prev => prev.map(c => c.id === id ? {
      ...c,
      unread: 0
    } : c));
  }
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight - (position.current ?? 0);
  }, [messages]);
  useEffect(() => {
    run(async () => {
      await load();
      if (current.current) await read(current.current);
    });
  }, [revision]);
  useEffect(() => {
    const dialog = panel.current;
    if (!dialog || !detail) return;
    if (matchMedia('(max-width: 1100px)').matches) dialog.showModal();else {
      dialog.show();
      infoButton.current?.focus();
    }
    return () => dialog.close();
  }, [detail]);
  function choose(c?: Chat) {
    current.current = c?.id || '';
    select(c);
    open(undefined);
    history([]);
    older(false);
    if (c) run(() => read(c.id));
  }
  function transition(mode: Mode) {
    if (!chat) return;
    const id = chat.id;
    run(async () => {
      await api(base + 'mode', {
        id,
        mode
      });
      if (current.current === id) {
        select({
          ...chat,
          mode
        });
        open(undefined);
      }
      await load();
      if (current.current === id) await read(id);
    }, 'Atendimento actualizado.');
  }
  return <main className={'inbox ' + (chat ? 'chosen' : '')}>
 <aside><div className="filters stack"><div className="line"><h2>Conversas</h2>
    <DrawerForm title="Pesquisar conversas" secondary trigger={<><Search/>Filtros</>} submit="Aplicar filtros"
      save={async d=>{
        await load(undefined,d.search,d.mode)
        filter(d.search)
        change(d.mode)
      }}>
      <label>Contacto<SearchField label="Pesquisar contactos" defaultValue={search} name="search"/></label>
      <label>Atendimento<Select name="mode" defaultValue={mode}><option value="">Todas as conversas</option>
        {Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label>
    </DrawerForm></div>
    {(mode||search)&&<div className="line"><Badge>{[search,modes[mode as Mode]].filter(Boolean).join(' · ')}</Badge>
      <Button onClick={()=>run(async()=>{await load(undefined,'','');filter('');change('')})}>Limpar</Button></div>}
  </div>
 {list.map(c => <Button key={c.id} className={'conversation ' + (c.id === chat?.id ? 'active' : '')} onClick={() => choose(c)}><Avatar name={c.name} /><span className="min-w-0 flex-1"><b className="block truncate">{c.name}</b><small className="block truncate">{c.snippet}</small></span><span><small>{time(c.updated)}</small>{c.unread > 0 && <b className="count">{c.unread}</b>}</span></Button>)}
 {loading?<p className="p-5">A carregar…</p>:!list.length && <p className="p-5">Nenhuma conversa encontrada.</p>}{moreChats && <Button onClick={() => run(() => load(list.at(-1)?.cursor))}>Mais conversas</Button>}</aside>
 {!chat ? <div className="empty"><MessagesSquare /><h2>Seleccione uma conversa</h2><p>O histórico aparecerá aqui.</p></div> : <section className="chat"><header><Button className="back" title="Voltar" onClick={() => choose()}><ArrowLeft /></Button><Avatar name={chat.name} /><div className="min-w-0 flex-1"><b className="block truncate">{chat.name}</b><small>WhatsApp · {modes[chat.mode]}</small></div>
 <Button ref={infoButton} title="Informações do contacto" onClick={() => {
          if (detail) open(undefined);else run(async () => {
            const d = await api<Detail>(base + 'details?id=' + chat.id);
            if (current.current === chat.id) open(d);
          });
        }}><Info /></Button></header>
 <div className="actions">{chat.mode==='human'&&<Button onClick={()=>transition('human')}>Assumir atendimento</Button>}{chat.mode !== 'ai' && <Button onClick={() => transition('ai')}>Devolver à IA</Button>}{chat.mode !== 'closed' && <Button onClick={() => transition('closed')}>Encerrar</Button>}</div>
 <div className="history" role="log" ref={scroll}>{more && <Button onClick={() => run(() => read(chat.id, messages[0].cursor))}>Histórico anterior</Button>}
 {messages.map((m,i) => <div key={m.id}>{(!i||new Date(messages[i-1].created*1000).toDateString()!==new Date(m.created*1000).toDateString())&&<div className="wa-date">{new Date(m.created*1000).toLocaleDateString("pt-PT")}</div>}<article className={m.author === 'contact' ? '' : 'out'} key={m.id}><div>{m.body}</div><small>{m.author === 'ai' ? 'IA' : m.author === 'human' ? 'Equipa' : chat.name} · {time(m.created)} · {status[m.status] || m.status}{m.job && ['unknown', 'failed', 'handoff', 'cancelled', 'retry','ready','working','thinking','action_pending','retrieving','sending'].includes(m.job) && m.status !== m.job ? ' · ' + status[m.job] : ''}{m.author!=='contact'&&(m.status==='sent'?<Check/>:['delivered','read'].includes(m.status)?<CheckCheck className={m.status==='read'?'wa-read':''}/>:null)}</small></article></div>)}</div>
 {chat.mode==='human'?<MessageBar key={chat.id} value={drafts[chat.id]||''}
    change={value=>write(prev=>({...prev,[chat.id]:value}))}
    send={async body=>{
      const id=chat.id
      await api(base+'send',{id,body})
      run(async()=>{await load();if(current.current===id)await read(id)})
    }}/>:<div className="composeBar"><span>{chat.mode==='ai'?'A IA está a atender.':'Conversa encerrada.'}</span>
    <Button className="wa-action" onClick={()=>transition('human')}>Assumir conversa</Button></div>}</section>}
 {detail && chat && <dialog className="contact" ref={panel} aria-label="Detalhes do contacto" onCancel={() => open(undefined)}><header><h2>Contacto</h2><Button className="ml-auto" title="Fechar" onClick={() => {
          open(undefined);
          infoButton.current?.focus();
        }}><X /></Button></header>
 <section className="p-5 grid gap-4"><Avatar name={detail.name} /><h2>{detail.name}</h2><p>WhatsApp · {detail.identity}</p><hr /><p>Responsável · {detail.owner || 'Sem atribuição'}</p><p>{detail.agent} · {detail.active ? 'Activo' : 'Inactivo'}</p><p>{modes[chat.mode]}</p><hr /><p>{detail.total} mensagens desde {new Date(detail.created * 1000).toLocaleDateString('pt-PT')}</p><ContactPanel key={chat.id} base={base} id={chat.id}/></section></dialog>}
 </main>;
}
