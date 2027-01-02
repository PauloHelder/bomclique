# BomClique

CRM de atendimento WhatsApp em português. A Sprint 01 tem implementação e testes locais parciais. Consulte [a matriz de aceitação](docs/SPRINT_01_ACCEPTANCE.md) antes de usar staging.

[Sprint 03 · Gestão de canais WhatsApp e configuração da Evolution](docs/SPRINT_03.md)

## Desenvolvimento local

Use Node 24 e npm com acesso ao registo. Na raiz em PowerShell, execute

```powershell
npm.cmd install
npm.cmd run setup
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run db:local
npm.cmd run db:seed
npm.cmd run dev
```

O setup gera segredos aleatórios em .dev.vars se o ficheiro ainda não existe. Também copia logo.png e favicon.png da raiz para public/brand. Ao substituir estes ficheiros, repita o setup e o build. Sem a imagem, a interface apresenta o nome.

Abra http://localhost:8787 usando exactamente esse host para a verificação de origem. Crie uma conta local com email fictício e palavra-passe de pelo menos oito caracteres. As contas locais entram nas duas organizações de demonstração como proprietárias. Seleccione Sorriso Prime e use **WhatsApp → Gerir canal → Simular recepção** com “Qual é o horário?”. Abra o Omnichat e actualize após a fila processar. Experimente “Quanto custa?” para transferir a conversa. Assuma o atendimento antes de enviar texto humano. A pré-visualização no Agente IA não envia mensagens.

O Vite gera os assets antes do arranque do Wrangler. Após alterar a interface repita o build. Nunca use as sementes ou o modo local em staging. Só o tema é guardado em localStorage.

Com o Worker em execução, use outra consola para testar a integração

```powershell
$env:WORKER_TEST = '1'
npm.cmd test -- tests/worker.test.ts
Remove-Item Env:WORKER_TEST
```

O teste cria contas e uma organização descartáveis no D1 local. Os testes por omissão usam SQLite em memória. Para uma instalação reproduzível, reveja e versione o package-lock.json após uma instalação completa. Nesta entrega o registo npm estava inacessível e o lockfile ainda não foi gerado.

## Mapa do projecto

- src/server/index.ts contém rotas e autorização. auth.ts e schema.ts configuram Better Auth e Drizzle.
- src/server/core.ts, webhook.ts, jobs.ts e providers.ts tratam entrada, persistência, fila e fornecedores.
- src/web contém o painel, Omnichat, componentes e temas.
- migrations/0001.sql define o esquema. tests/seed.sql contém apenas dados fictícios.
- wrangler.jsonc define o Worker, assets, limites, filas e D1.

Consulte [arquitectura](docs/ARCHITECTURE.md) e [deploy](docs/DEPLOY_CLOUDFLARE.md).
