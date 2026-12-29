import { readFileSync } from 'node:fs'

const { env: { staging } } = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'))
const db = staging.d1_databases.find(entry => entry.binding === 'DB')
const errors = []
if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(db?.database_id) ||
    db.database_id === '00000000-0000-0000-0000-000000000000') {
  errors.push('Configure o database_id da base D1 de staging.')
}
if (!/^https:\/\/bomclique-staging\.[a-z0-9-]+\.workers\.dev$/.test(staging.vars.BASE_URL) ||
    /\.subdomain\./i.test(staging.vars.BASE_URL)) {
  errors.push('Configure BASE_URL com o subdomínio workers.dev da conta.')
}
if (staging.vars.MODE !== 'staging' || staging.name !== 'bomclique-staging') {
  errors.push('Confirme MODE e o nome do Worker de staging.')
}
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
}
