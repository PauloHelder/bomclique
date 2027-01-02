import {Servers} from './servers'
import {useFeed} from './live'
import {Studio} from './studio'
import {Library, ShoppingBag, Columns3,CalendarDays,Plug,Activity} from 'lucide-react'
import {Channel} from './whatsapp'
import { Badge, Breadcrumb, Card, DataTable, Distribution, DrawerForm, Dropdown, EmptyState, KPI, Palette, Select, Textarea, Toast } from './components/ui/patterns'
import { CheckCheck, Plus, Pencil } from 'lucide-react'
import { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { LayoutDashboard, MessagesSquare, Radio, Bot, Users, PanelLeft, LogOut, ArrowRight, Building2, ChevronDown, RefreshCw, TriangleAlert } from 'lucide-react';
import { Brand, Theme, Button, Input, Skeleton, api, type Context, type Org } from './ui';
import { Inbox } from './inbox';
import './style.css';
const nav = [['Visão geral', LayoutDashboard], ['Omnichat', MessagesSquare], ['WhatsApp', Radio], ['Agentes IA', Bot], ['Equipa', Users], ['Conhecimento',Library], ['Catálogo',ShoppingBag], ['Pipeline e vendas',Columns3], ['Agendamentos',CalendarDays], ['Configurações',Plug], ['Consumo',Activity]] as const;
function App() {
  const [local, setLocal] = useState(false),
    [ready, setReady] = useState(false),
    [orgs, setOrgs] = useState<Org[]>(),
    [org, pick] = useState<Org>(),
    [page, go] = useState(0),
    [compact, toggle] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, show] = useState(''),
    [error, fail] = useState(false),
    [revision, refresh] = useState(0);
  const run: Context['run'] = async (fn, success) => {
    setBusy(true);
    show('');
    fail(false);
    try {
      await fn();
      if (success) show(success);
    } catch (err) {
      fail(true);
      show((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  async function load() {
    setLocal((await api<{
      local: boolean;
    }>('config')).local);
    try {
      setOrgs(await api<Org[]>('orgs'));
    } catch (err) {
      if ((err as Error).message !== 'Inicie sessão.') throw err;
    } finally {
      setReady(true);
    }
  }
  useEffect(() => {
    run(load);
  }, []);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => show(''), 6000);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  const [register, setRegister] = useState(false)
  function auth() {
    return <form className="grid gap-4" onSubmit={event=>{
      event.preventDefault()
      if (busy) return
      const data = Object.fromEntries(new FormData(event.currentTarget))
      run(async ()=>{
        if(local){
          await api(register?'auth/sign-up/email':'auth/sign-in/email',{...data,name:'Operador'})
          await load()
        } else location.assign((await api<{url:string}>('auth/sign-in/social',{provider:'google',callbackURL:location.origin})).url)
      })
    }}>
      {local?<><label>Email<Input name="email" type="email" required autoComplete="email"/></label>
        <label>Palavra-passe<Input type="password" name="password" required minLength={8} autoComplete={register?'new-password':'current-password'}/></label></>
        :<p>Continue com a sua conta Google para aceder ao espaço de atendimento.</p>}
      <Button type="submit" className="primary" disabled={busy}>
        {local ? register ? 'Criar conta' : 'Entrar' : 'Continuar com Google'}
      </Button>
      {local && <Button type="button" disabled={busy} onClick={()=>{show(''); setRegister(!register)}}>
        {register ? 'Voltar ao início de sessão' : 'Criar conta de teste'}
      </Button>}
    </form>
  }
  const logout = <Button title="Terminar sessão" onClick={() => run(async () => {
    await api('auth/sign-out', {});
    location.reload();
  })}><LogOut /></Button>;
  const ctx = {
    org: org!,
    local,
    run
  };
  return <div aria-busy={busy}>
 {busy && <div className="progress" />}
 {notice && <Toast error={error} onClose={()=>show("")}>{notice}</Toast>}
 {!org ? <main className="fullscreen entry"><div className="absolute right-5 top-5 flex gap-2"><Theme />{orgs && logout}</div>
 <section className="card grid gap-5"><Brand />
 {!ready ? <Button onClick={() => run(load)}>Carregar aplicação</Button> : !orgs ? <><div><h1>{register ? 'Criar conta de teste' : 'Boas-vindas'}</h1></div>{auth()}</> : <><h1>Escolha uma organização</h1>{orgs.map(o => <Button className="row" key={o.id} onClick={() => {
            pick(o);
            go(0);
          }}><Building2 />{o.name}<ArrowRight className="ml-auto" /></Button>)}
 <DrawerForm title="Criar organização" trigger={<><Plus/>Criar organização</>} submit="Criar organização" save={async d=>{
    await api('orgs',d)
    await load()
    show('Organização criada.')
    fail(false)
  }}><label>Nome da organização<Input name="name" required maxLength={100}/></label></DrawerForm></>}
 </section></main> : <div className={'shell ' + (compact ? 'compact' : '')}>
 <nav><Brand />{nav.map(([label, Icon], i) => i < 2 || org.role !== 'agent' ? <Button title={label} key={label} aria-current={page===i?"page":undefined} className={page === i ? 'selected' : ''} onClick={() => go(i)}><Icon /><span>{label}</span></Button> : null)}
 <small className="mt-auto">{local ? 'Ambiente local' : 'Staging'}</small></nav>
 <div className="work"><header><Button className="collapseBtn" title={compact?"Expandir menu":"Recolher menu"} aria-expanded={!compact} onClick={() => toggle(!compact)}><PanelLeft /></Button><Brand /><Breadcrumb page={nav[page][0]}/><Palette pages={nav.slice(0,org.role==="agent"?2:nav.length).map(n=>n[0])} go={go}/>
 <Button className="ml-auto org" title="Mudar organização" onClick={() => pick(undefined)}><span className="truncate">{org.name}</span><ChevronDown /></Button>
 <Button title="Actualizar" onClick={() => refresh(revision + 1)}><RefreshCw /></Button><Theme />{logout}</header>
 {page === 1 ? <Inbox {...ctx} revision={revision} /> : <div className="content" key={page + '-' + revision}>
 {page>1&&<h1 className="mb-4">{nav[page][0]}</h1>}
 {page===9&&<><h2 className="mb-4">Integrações</h2><Servers base={'o/'+org.id+'/'}/></>}
 {(page===3||page>=5)&&<Studio {...ctx} section={['','','','profiles','','documents','services','pipeline','agenda','integrations','diagnostics'][page]}/>}
 {page>=5?null:page === 0 ? <Dashboard {...ctx} go={go} /> : page === 4 ? <Team org={org} notify={message=>{fail(false);show(message)}} /> : <Settings {...ctx} agentPage={page === 3} />}
 </div>}</div></div>}
 </div>;
}
function Dashboard({
  org,
  run,
  go
}: Context & {
  go: (n: number) => void;
}) {
  const [data, set] = useState<Record<string, number>>();
  const latest=useRef(0)
  async function update(){const n=++latest.current;const result=await api<Record<string,number>>('o/'+org.id+'/dashboard');if(n===latest.current)set(result)}
  useFeed(org.id,update,false)
  useEffect(()=>{run(update)},[org.id]);
  return <>
    <div className="line"><div><h1>Visão geral</h1><p>{org.name} · WhatsApp</p></div>
      <Button className="primary" onClick={()=>go(1)}><MessagesSquare/>Abrir conversas</Button></div>
    <div className="metrics">
      <KPI label="Conversas" value={data?.total} icon={MessagesSquare}/>
      <KPI label="Com IA" value={data?.ai} icon={Bot}/>
      <KPI label="Com a equipa" value={data?.human} icon={Users}/>
      <KPI label="Encerradas" value={data?.closed} icon={CheckCheck}/>
    </div>
    <div className="settings">
      <Card className="stack"><h2>Atalhos</h2>
        {nav.map(([name,Icon],i)=>i>0&&(i===1||org.role!=='agent')&&
          <Button className="row" key={name} onClick={()=>go(i)}><Icon/>{name}<ArrowRight className="ml-auto"/></Button>)}
      </Card>
      <Card className="stack"><h2>Distribuição das conversas</h2>
        {!data?<Skeleton/>:data.total?<Distribution total={data.total} rows={[['Com IA',data.ai],['Com a equipa',data.human],['Encerradas',data.closed]]}/>:
          <EmptyState>Receba a primeira mensagem pelo canal WhatsApp.</EmptyState>}
        {!!data?.issues&&<p className="error flex gap-2"><TriangleAlert/>{data.issues} conversa(s) com envio suspenso. Confira o histórico.</p>}
      </Card>
    </div>
  </>
}
function Team({org,notify}:{org:Org,notify:(message:string)=>void}){
  return <Card className="line"><div><h2>Associar conta existente</h2><p>ID da organização · {org.id}</p></div>
    <DrawerForm title="Adicionar à equipa" submit="Associar conta" save={async data=>{
      await api('o/'+org.id+'/member',data)
      notify('Conta associada.')
    }}>
      <label>Email<Input name="email" required type="email"/></label>
      <label>Perfil<Select name="role"><option value="agent">Atendente</option>{org.role==='owner'&&<option value="admin">Administrador</option>}</Select></label>
    </DrawerForm>
  </Card>
}
type Item = {
  question: string;
  answer: string;
  id: string;
};
type Config = {
  channel?: {
    phone: string;
  };
  agent: {
    name: string;
    instructions: string;
    active: number;
  };
  faq: Item[];
};
function Settings({
  org,
  local,
  run,
  agentPage
}: Context & {
  agentPage: boolean;
}) {
  const base = 'o/' + org.id + '/';
  const [data, set] = useState<Config>(),
    [reply, preview] = useState('');
  const load = async () => set(await api<Config>(base + 'settings'));
  useEffect(() => {
    run(load);
  }, []);
  if (!data) return <Skeleton />;
  const {
    agent,
    faq
  } = data;
  async function save(op:string,p:object){
    await api(base+op,p)
    run(load,op==='test'?local?'Mensagem recebida no Omnichat.':'Ligação verificada.':'Alterações guardadas.')
  }
  function question(item?:Item){
    return <DrawerForm title={item?'Editar pergunta':'Adicionar pergunta'} secondary={!!item}
      trigger={item?<><Pencil/>Editar</>:<><Plus/>Adicionar pergunta</>} submit={item?'Actualizar':'Adicionar'}
      save={d=>save('faq',{...d,id:item?.id})}>
      <label>Pergunta<Input required name="question" defaultValue={item?.question}/></label>
      <label>Resposta<Textarea required name="answer" defaultValue={item?.answer}/></label>
    </DrawerForm>
  }
  if(!agentPage)return <Channel local={local} base={base}/>
  return <div className="settings">
    <Card className="stack"><div className="line"><h2>{agent.name}</h2><Badge active={!!agent.active}>{agent.active?'Activo':'Inactivo'}</Badge></div>
      <p>{agent.instructions}</p>
      <DrawerForm title="Editar agente" submit="Guardar agente" save={d=>save('agent',{...d,active:!!d.active})}>
        <label>Nome<Input name="name" required defaultValue={agent.name}/></label>
        <label>Instruções<Textarea maxLength={1000} name="instructions" defaultValue={agent.instructions}/></label>
        <label className="flex! items-center"><Input type="checkbox" name="active" defaultChecked={!!agent.active}/>Automação activa</label>
      </DrawerForm>
      <DrawerForm title="Testar agente" secondary submit="Pré-visualizar" keepOpen onOpen={()=>preview('')}
        save={async d=>{preview('');preview((await api<{answer:string}>(base+'preview',d)).answer)}}>
        <p>Sem envio pelo WhatsApp</p><label>Mensagem<Input required name="body"/></label><output>{reply}</output>
      </DrawerForm>
    </Card>
    <Card className="stack"><div className="line"><h2>Base de conhecimento</h2>{question()}</div>
      {!faq.length?<EmptyState>Ainda não há perguntas.</EmptyState>:<DataTable columns={['Pergunta e resposta','Acções']}
        rows={faq.map(f=>({id:f.id,cells:[<Dropdown label={f.question}><p>{f.answer}</p></Dropdown>,
          <div className="flex flex-wrap gap-1">{question(f)}<Button className="error" onClick={()=>{
            if(confirm('Eliminar esta pergunta?'))run(async()=>{await api(base+'remove',{id:f.id});await load()},'Pergunta eliminada.')
          }}>Eliminar</Button></div>]}))}/>}
    </Card>
  </div>
}
if (localStorage.theme === 'dark') document.documentElement.classList.add('dark');
createRoot(document.getElementById('root')!).render(<App />);
