// Simulate WebSocket quota exhaustion, using the isolated local Worker and a controllable polling clock.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const base='http://localhost:8791'
;(async()=>{
 const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true})
 try{
 const page=await browser.newPage()
 page.setDefaultTimeout(12000)
 let reads=0,writes=0
 page.on('request',req=>{if(req.url().includes('/chats?'))reads++;if(req.url().endsWith('/read'))writes++})
 await page.addInitScript(()=>{
  window.WebSocket=class {constructor(){throw Error('quota')}}
  const interval=window.setInterval.bind(window),clear=window.clearInterval.bind(window)
  window.setInterval=(fn,delay,...args)=>{
   if(delay===30000){window.poll=fn;return 900001}
   return interval(fn,delay,...args)
  }
  window.clearInterval=id=>{if(id===900001)window.poll=null;else clear(id)}
 })
 const post=async(path,data)=>{
 const r=await page.request.post(base+'/api/'+path,{data,headers:{Origin:base}})
 assert.equal(r.status(),200,path)
 return r.json()
 }
 await post('auth/sign-up/email',{name:'QA',email:crypto.randomUUID()+'@example.test',password:crypto.randomUUID()})
 const {id}=await post('orgs',{name:'Quota'})
 const path='o/'+id+'/'
 await post(path+'channel',{phone:'fake-'+id})
 await page.goto(base)
 await page.getByRole('button',{name:'Quota',exact:true}).click()
 await page.locator('nav button[title=Omnichat]').click()
 await page.getByText('Nenhuma conversa encontrada.').waitFor()
 await post(path+'test',{body:'Sem cobertura'})
 await page.evaluate(()=>window.poll())
 await page.locator('.conversation .count').waitFor()
 await page.locator('.conversation').click()
 await page.locator('.history article').waitFor()
 await page.waitForTimeout(500)
 for(let i=0;i<2;i++){
 const response=page.waitForResponse(r=>r.url().includes('/chats?'))
 await page.evaluate(()=>window.poll())
 await response
 await page.waitForTimeout(300)
 }
 assert.equal(writes,1)
 const count=reads
 await page.evaluate(()=>{
 Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true})
 document.dispatchEvent(new Event('visibilitychange'))
 })
 assert.equal(await page.evaluate(()=>window.poll),null)
 await page.waitForTimeout(600)
 assert.equal(reads,count)
 await page.evaluate(()=>{
 delete document.visibilityState
 document.dispatchEvent(new Event('visibilitychange'))
 })
 await page.locator('nav button[title="Visão geral"]').click()
 await page.locator('.metrics').waitFor()
 assert.equal(await page.evaluate(()=>window.poll),null)
 console.log('Fallback 30s, hidden tab, navigation, no repeated read writes OK')
 }finally{await browser.close()}
})().catch(err=>{console.error(err.message);process.exitCode=1})
