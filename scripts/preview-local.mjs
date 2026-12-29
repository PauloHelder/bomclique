import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
const port=Number(process.argv[2]||4173)
const now = () => Math.floor(Date.now()/1000)
const chats = ['Ana Silva','Pedro Costa','Maria Lopes'].map((name,i)=>({
  name,id:String(i+1),mode:['ai','human','closed'][i],updated:now()-600*i,
  unread:0,cursor:3-i,snippet:['Qual é o horário?','Quero marcar uma consulta.','Obrigada!'][i]
}))
const history = new Map(chats.map(c=>[c.id,[{id:'1',cursor:1,created:c.updated,body:c.snippet,author:'contact',status:'received'}]]))
const types={html:'text/html',js:'text/javascript',css:'text/css',png:'image/png'}
createServer(async(req,res)=>{
  try {
    const {pathname,searchParams:q}=new URL(req.url,'http://localhost')
    if(!pathname.startsWith('/api/')){
      const file=pathname==='/'?'/index.html':pathname
      if(!/^\/(index\.html|(?:assets|brand)\/[\w.-]+)$/.test(file)) throw Error()
      const bytes=readFileSync(new URL('../dist'+file,import.meta.url))
      res.setHeader('Content-Type',types[file.split('.').pop()]||'application/octet-stream')
      return res.end(bytes)
    }
    res.setHeader('Content-Type','application/json')
    const reply=value=>res.end(JSON.stringify(value))
    const op=pathname.split('/').pop()
    if(req.method==='GET'){
      const id=q.get('id'),mode=q.get('mode')
      const chat=chats.find(c=>c.id===id)
      switch(op){
        case 'config': return reply({local:true})
        case 'orgs': return reply([{name:'Sorriso Prime · Demonstração',id:'demo',role:'owner'}])
        case 'dashboard': return reply({total:chats.length,...Object.fromEntries(['ai','human','closed'].map(m=>[m,chats.filter(c=>c.mode===m).length]))})
        case 'chats': return reply(chats.filter(c=>(!['ai','human','closed'].includes(mode)||mode===c.mode)&&c.name.toLowerCase().includes((q.get('search')||'').toLowerCase())))
        case 'history': if(chat)chat.unread=0; return reply((history.get(id)||[]).filter(m=>m.cursor<Number(q.get('cursor')||Infinity)).slice(-40))
        case 'details': return reply({...chat,identity:'Demo',agent:'Assistente',active:1,total:history.get(id).length,created:history.get(id)[0].created})
        case 'settings': return reply({channel:{phone:'fake-demo'},agent:{name:'Assistente',instructions:'Responder a perguntas sobre a clínica.',active:1},faq:[{id:'1',question:'Qual é o horário?',answer:'Das 8h às 17h.'}]})
      }
    }
    if(req.method==='POST' && ['mode','send','test'].includes(op) && req.headers.origin==='http://127.0.0.1:'+port){
      let body=''
      for await(const chunk of req) body+=chunk
      const d=JSON.parse(body)
      const id=op==='test'?'wa-demo':d.id
      let c=chats.find(c=>c.id===id)
      if(op!=='mode' && (typeof d.body!=='string'||!d.body.trim()||d.body.length>4000)){
        res.statusCode=400
        return reply({error:'Mensagem inválida.'})
      }
      if(op==='test'&&!c){
        c={id,name:'Amélia Costa',mode:'ai',updated:now(),unread:0,cursor:4}
        chats.unshift(c)
        history.set(id,[])
      }
      if(op==='mode') c.mode=d.mode
      else {
        const messages=history.get(c.id)
        c.snippet=d.body
        c.updated=now()
        if(op==='test')c.unread++
        chats.sort((a,b)=>b.updated-a.updated)
        messages.push({id:String(messages.length+1),cursor:messages.length+1,created:c.updated,author:op==='test'?'contact':'human',status:op==='test'?'received':'Simulado',body:d.body})
      }
      return reply({})
    }
    res.statusCode=501
    reply({error:'Indisponível na demonstração local.'})
  } catch {res.writeHead(404).end()}
}).listen(port,'127.0.0.1')
