import {useLayoutEffect, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode} from 'react'
import {ChevronLeft, ChevronRight, Search, X, type LucideIcon} from 'lucide-react'
import {Button, Input} from './controls'

export function IconButton({title, ...props}:ComponentProps<'button'> & {title:string}) {
  return <Button type="button" title={title} aria-label={title} {...props}/>
}
export const Select = (props:ComponentProps<'select'>) => <select {...props}/>
export const Textarea = (props:ComponentProps<'textarea'>) => <textarea {...props}/>
export function Card({className='',...props}:ComponentProps<'section'>) {
  return <section className={'card '+className} {...props}/>
}
export function Badge({children,active=false}:{children:ReactNode,active?:boolean}) {
  return <span className={'badge'+(active?' live':'')}>{children}</span>
}
export function KPI({label,value,icon:Icon}:{label:string,value?:number,icon:LucideIcon}) {
  return <Card className="line"><div><p>{label}</p><strong>{value ?? '—'}</strong></div><span className="tile"><Icon/></span></Card>
}
export function Distribution({rows,total}:{rows:[string,number][],total:number}) {
  return <div className="stack">{rows.map(([label,n])=><div className="chart" key={label}>
    <span>{label}</span><progress aria-label={label} max={total||1} value={n}/><b>{total?Math.round(100*n/total):0}%</b>
  </div>)}</div>
}
export function EmptyState({children}:{children:ReactNode}) {
  return <p className="p-5 text-center">{children}</p>
}
export function ErrorState({children}:{children:ReactNode}) {
  return <p role="alert" className="error">{children}</p>
}
export function Toast({error,children,onClose}:{error:boolean,children:ReactNode,onClose:()=>void}) {
  return <Button role="alert" className={'toast '+(error?'error':'')} onClick={onClose}>{children}<X/></Button>
}
export function Breadcrumb({page}:{page:string}) {
  return <div className="crumb"><span>Espaço de trabalho</span><ChevronRight/><b>{page}</b></div>
}
export function SearchField({label,...props}:ComponentProps<'input'> & {label:string}) {
  return <div className="searchField"><Search/><Input type="search" aria-label={label} placeholder={label} {...props}/></div>
}
type OverlayProps={title:string,children:ReactNode,close:()=>void,locked?:boolean}
export function Modal({title,children,close,locked,side=false}:OverlayProps & {side?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null)
  const id=useId()
  useLayoutEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('input:not([readonly]),textarea,select')?.focus()
    return ()=>dialog.close()
  },[])
  return <dialog className={side?'drawer':'modal'} ref={ref} aria-labelledby={id}
    onCancel={e=>{e.preventDefault();if(!locked)close()}}>
    <header><h2 id={id}>{title}</h2><IconButton title="Fechar" className="ml-auto" disabled={locked} onClick={close}><X/></IconButton></header>
    {children}
  </dialog>
}
export const Offcanvas=(props:OverlayProps)=><Modal {...props} side/>
type FormProps={
  title:string, trigger?:ReactNode, submit:string, children:ReactNode, secondary?:boolean,
  save:(data:Record<string,string>)=>Promise<unknown>, keepOpen?:boolean,
  disabled?:boolean,onOpen?:()=>void
}
export function DrawerForm({title,trigger,submit,children,secondary,save,keepOpen,disabled,onOpen}:FormProps) {
  const [open,set]=useState(false),[busy,lock]=useState(false),[error,fail]=useState('')
  const close=()=>set(false)
  return <>
    <Button type="button" disabled={disabled} aria-haspopup="dialog" className={secondary?'outlineBtn':'primary'}
      onClick={()=>{fail('');onOpen?.();set(true)}}>{trigger??title}</Button>
    {open && <Offcanvas title={title} close={close} locked={busy}>
      <form aria-busy={busy} onSubmit={async e=>{
        e.preventDefault()
        if(busy)return
        const data=Object.fromEntries(new FormData(e.currentTarget)) as Record<string,string>
        lock(true)
        fail('')
        try {await save(data);if(!keepOpen)close()}
        catch(err){fail((err as Error).message)}
        finally {lock(false)}
      }}>
        <fieldset disabled={busy}>{children}</fieldset>
        {error && <ErrorState>{error}</ErrorState>}
        <footer><Button type="button" disabled={busy} onClick={close}>Cancelar</Button>
          <Button className="primary" disabled={busy}>{busy?'A processar…':submit}</Button></footer>
      </form>
    </Offcanvas>}
  </>
}
export function Palette({pages,go}:{pages:string[],go:(i:number)=>void}) {
  const [open,set]=useState(false),[term,search]=useState('')
  function show(){search('');set(true)}
  useEffect(()=>{
    function handle(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog:modal')){
        e.preventDefault();show()
      }
    }
    window.addEventListener('keydown',handle)
    return ()=>window.removeEventListener('keydown',handle)
  },[])
  const matches=pages.map((label,i)=>({label,i})).filter(p=>p.label.toLowerCase().includes(term.toLowerCase()))
  function visit(i:number){set(false);go(i)}
  return <><IconButton title="Pesquisar páginas (Ctrl+K)" onClick={show}><Search/></IconButton>
    {open&&<Modal title="Ir para" close={()=>set(false)}><div className="stack p-4">
      <SearchField label="Pesquisar páginas" value={term} onChange={e=>search(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'&&matches.length)visit(matches[0].i)}}/>
      {matches.map(p=><Button key={p.i} onClick={()=>visit(p.i)}>{p.label}</Button>)}
      {!matches.length&&<EmptyState>Nenhuma página encontrada.</EmptyState>}
    </div></Modal>}</>
}
export function Dropdown({label,children}:{label:string,children:ReactNode}){
  return <details><summary>{label}</summary>{children}</details>
}
export function Tabs({labels,value,change}:{labels:string[],value:number,change:(i:number)=>void}){
  return <div className="flex flex-wrap gap-1">{labels.map((label,i)=><Button aria-pressed={i===value} key={label} onClick={()=>change(i)}>{label}</Button>)}</div>
}
export function Pagination({page,count,change}:{page:number,count:number,change:(i:number)=>void}){
  return <div className="line"><IconButton title="Anterior" disabled={!page} onClick={()=>change(page-1)}><ChevronLeft/></IconButton>
    {page+1} / {count}<IconButton title="Seguinte" disabled={page>=count-1} onClick={()=>change(page+1)}><ChevronRight/></IconButton></div>
}
export function DataTable({columns,rows}:{columns:string[],rows:{id:string,cells:ReactNode[]}[]}){
  const [index,set]=useState(0),count=Math.ceil(rows.length/8),page=Math.max(0,Math.min(index,count-1))
  return <><div className="overflow-auto"><table><thead><tr>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
    <tbody>{rows.slice(page*8,page*8+8).map(row=><tr key={row.id}>{row.cells.map((cell,i)=><td key={columns[i]}>{cell}</td>)}</tr>)}</tbody></table></div>
    {count>1&&<Pagination page={page} count={count} change={set}/>}</>
}

