import {useLayoutEffect, useRef, useState} from 'react'
import {MessageCircle, Send, Smile} from 'lucide-react'
import {Avatar, Button, Input} from './ui'
import {Badge, DrawerForm, Offcanvas} from './components/ui/patterns'

export function MessageBar({value,change,send,label='Enviar mensagem'}:{
  value:string, change:(value:string)=>void, send:(body:string)=>Promise<void>, label?:string
}){
  const field=useRef<HTMLTextAreaElement>(null)
  const [busy,lock]=useState(false),[error,fail]=useState(''),[emoji,toggle]=useState(false)
  useLayoutEffect(()=>{
    const el=field.current!
    el.style.height='auto'
    el.style.height=Math.min(132,el.scrollHeight)+'px'
  },[value])
  function insert(symbol:string){
    const el=field.current!
    const start=el.selectionStart
    const next=value.slice(0,start)+symbol+value.slice(el.selectionEnd)
    if(next.length<=4000){
      change(next)
      requestAnimationFrame(()=>{el.focus();el.setSelectionRange(start+symbol.length,start+symbol.length)})
    }
    toggle(false)
  }
  return <form className="wa-compose" onSubmit={async e=>{
    e.preventDefault()
    if(busy||!value.trim())return
    lock(true);fail('');toggle(false)
    try{await send(value.trim());change('')}
    catch(err){fail((err as Error).message)}
    finally{lock(false);field.current?.focus()}
  }}>
    {error&&<p className="error" role="alert">{error}</p>}
    {emoji&&<div className="wa-emoji">{['👍','😊','🙏','❤️','👋','✅','🙂','🎉'].map(symbol=>
      <Button type="button" key={symbol} onClick={()=>insert(symbol)}>{symbol}</Button>)}</div>}
    <div className="wa-row">
      <Button type="button" title="Emojis" aria-expanded={emoji} disabled={busy} onClick={()=>toggle(!emoji)}><Smile/></Button>
      <textarea ref={field} rows={1} aria-label="Mensagem" placeholder="Escreva uma mensagem" maxLength={4000}
        readOnly={busy} value={value} onChange={e=>change(e.target.value)}
        onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){
            e.preventDefault()
            if(!e.repeat)e.currentTarget.form?.requestSubmit()
          }
        }}/>
      <Button className="wa-send" title={label} aria-label={label} disabled={busy||!value.trim()}><Send/></Button>
    </div>
  </form>
}

export function Channel({local,phone,id,save}:{local:boolean,phone?:string,id:string,save:(op:string,p:object)=>Promise<void>}){
  const [sending,lock]=useState(false)
  const [open,set]=useState(false),[draft,write]=useState(''),[messages,append]=useState<string[]>([])
  const end=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{end.current?.scrollIntoView({block:'end'})},[messages,open])
  return <section className="card wa-channel stack">
    <div className="line"><div className="flex gap-3 items-center"><span className="wa-icon"><MessageCircle/></span>
      <div><h2>WhatsApp Business</h2><p>{local?'Simulador local':'Meta Cloud API'}</p></div></div>
      <Badge active={!!phone}>{phone?'Configurado':'Por configurar'}</Badge>
    </div>
    <div className="line border-t pt-4"><div><p>ID do número</p><b>{phone||'Sem número associado'}</b></div>
    {!phone?<DrawerForm title="Associar canal" submit="Associar canal" save={d=>save('channel',d)}>
      <label>ID do número de teste<Input required name="phone" defaultValue={local?'fake-'+id:''} readOnly={local}/></label>
    </DrawerForm>:local?<Button className="wa-action" onClick={()=>set(true)}><MessageCircle/>Simular recepção</Button>:
      <DrawerForm title="Testar ligação" submit="Testar ligação" save={d=>save('test',d)}>
        <p>Verificar a ligação ao canal {phone}.</p>
      </DrawerForm>}
    </div>
    {open&&<Offcanvas locked={sending} title="Simular recepção" close={()=>set(false)}>
      <div className="wa-simulator">
        <header><Avatar name="Amélia Costa"/><div><b>Amélia Costa</b><p>Contacto fictício</p></div></header>
        <div className="history" role="log">
          <p className="wa-note">Escreva como Amélia. Consulte as respostas no Omnichat. Nenhuma mensagem será enviada para um número real.</p>
          {messages.map((body,i)=><article key={i} className="out">{body}<small className="block">Recebida no Omnichat</small></article>)}
          <div ref={end}/>
        </div>
        <div className="wa-suggestions">{['Qual é o horário?','Quanto custa?'].map(q=><Button disabled={sending} key={q} onClick={()=>write(q)}>{q}</Button>)}</div>
        <MessageBar value={draft} change={write} label="Simular recepção" send={async body=>{
          lock(true)
          try{await save('test',{body})}finally{lock(false)}
          append(prev=>[...prev,body])
        }}/>
      </div>
    </Offcanvas>}
  </section>
}
