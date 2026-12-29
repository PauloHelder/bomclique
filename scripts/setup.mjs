import {existsSync,copyFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
const secret=()=>randomBytes(32).toString('hex')
if(!existsSync('.dev.vars'))writeFileSync('.dev.vars',['BETTER_AUTH_SECRET','VERIFY_TOKEN','META_SECRET'].map(k=>k+'='+secret()).join('\n'),{flag:'wx'})
mkdirSync('public/brand',{recursive:true})
for (const file of ['logo.png', 'favicon.png']) { if (existsSync(file)) copyFileSync(file, 'public/brand/' + file) }
