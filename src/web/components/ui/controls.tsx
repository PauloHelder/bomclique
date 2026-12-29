import type {ComponentProps} from 'react'

// Componentes nativos adaptados ao padrão de composição shadcn/ui.
export function Input({className='',...props}:ComponentProps<'input'>){
 return <input data-slot="input" className={'min-w-0 rounded-md focus-visible:ring-ring disabled:opacity-50 '+className} {...props}/>
}
export function Button({className='',...props}:ComponentProps<'button'>){
 return <button data-slot="button" className={'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:opacity-50 '+className} {...props}/>
}
export function Skeleton(){
 return <div role="status" aria-label="A carregar" data-slot="skeleton" className="motion-safe:animate-pulse rounded-md bg-border h-10"/>
}
