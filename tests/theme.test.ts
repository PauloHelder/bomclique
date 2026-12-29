import {readFileSync} from 'node:fs'
import {test,expect} from 'vitest'

function luminance(hex:string){
 const [r,g,b]=hex.match(/../g)!.map(x=>parseInt(x,16)/255)
 .map(n=>n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4)
 return .2126*r+.7152*g+.0722*b+.05
}
const css=readFileSync('src/web/style.css','utf8')
for(const theme of [':root','.dark']){
 test('Contraste dos tokens '+theme,()=>{
 const rules=css.split(theme+'{')[1].split('}')[0]
 const tokens=Object.fromEntries([...rules.matchAll(/--([\w-]+):#([a-f0-9]{3,6})/g)].map(([,k,h])=>[k,luminance(h.length===3?h.repeat(2):h)]))
 for(const surface of ['background','card','raised']){
 for(const text of ['foreground','muted','destructive','warning','success','ring']){
 const ratio=tokens[text]/tokens[surface]
 expect(Math.max(ratio,1/ratio),text+' on '+surface).toBeGreaterThanOrEqual(text==='ring'?3:4.5)
 }
 }
 })
}
