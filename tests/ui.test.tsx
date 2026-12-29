import {MessageBar,Channel} from '../src/web/whatsapp'
import {renderToStaticMarkup as render} from 'react-dom/server'
import {test,expect} from 'vitest'
import {DrawerForm,Offcanvas,Distribution,DataTable} from '../src/web/components/ui/patterns'
import {Inbox} from '../src/web/inbox'

test('Painel lateral tem título acessível e botão de fecho',()=>{
  const html=render(<Offcanvas title="Editar agente" close={()=>{}}>Nome</Offcanvas>)
  expect(html).toContain('class="drawer"')
  expect(html).toContain('aria-labelledby=')
  expect(html).toContain('Editar agente')
  expect(html).toContain('aria-label="Fechar"')
})

test('O formulário fechado expõe apenas o botão de abertura',()=>{
  const html=render(<DrawerForm title="Adicionar" submit="Guardar" save={async()=>{}}><input/></DrawerForm>)
  expect(html).toContain('aria-haspopup="dialog"')
  expect(html).not.toContain('<input')
})

test('Omnichat inicia com filtros recolhidos',()=>{
  const html=render(<Inbox org={{name:'Demo',id:'1',role:'agent'}} local run={()=>{}} revision={0}/>)
  expect(html).toContain('Filtros')
  expect(html).not.toContain('<form')
})

test('Distribuição inclui percentagens e rótulos textuais',()=>{
  const html=render(<Distribution rows={[['Equipa',1]]} total={4}/>)
  expect(html).toContain('25%')
  expect(html).toContain('aria-label="Equipa"')
})

test('A tabela limita a página a oito linhas',()=>{
  const html=render(<DataTable columns={['Nome']} rows={Array.from({length:9},(_,i)=>({id:String(i),cells:['Linha '+i]}))}/>)
  expect(html).toContain('Linha 7')
  expect(html).not.toContain('Linha 8')
  expect(html).toContain('Seguinte')
})

test('WhatsApp permite texto no rodapé e bloqueia mensagens vazias',()=>{
  const bar=(value:string)=>render(<MessageBar value={value} change={()=>{}} send={async()=>{}}/>)
  expect(bar(' ')).toContain('disabled=""')
  expect(bar('Olá')).not.toContain('disabled=""')
  expect(bar('Olá')).toContain('<textarea')
})

test('Simulador disponível apenas no canal local configurado',()=>{
  const channel=(local:boolean,phone?:string)=>render(<Channel id="1" local={local} phone={phone} save={async()=>{}}/>)
  expect(channel(true,'demo')).toContain('Simular recepção')
  expect(channel(false,'1')).toContain('Testar ligação')
  expect(channel(false,'1')).not.toContain('Simular recepção')
  expect(channel(true)).toContain('Associar canal')
})
