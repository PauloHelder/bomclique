# Staging em workers.dev

## Omnichannel em tempo real

Aplicar a migração aditiva `0005_live_inbox.sql` após 0004, com a mesma política de autorização e backup descrita abaixo. O Worker declara a classe `InboxHub`, binding `HUB` e migração SQLite `v1-inbox` para Durable Objects. Conferir o histórico de migrações da conta antes da primeira publicação. Não alterar tags já aplicadas. O rollback deve manter a classe e o binding disponíveis enquanto existirem clientes ou versões que dependam deles.

O Worker valida a sessão Better Auth, a origem e a participação em `GET /api/o/:org/live`. A sala corresponde ao ID da organização. Cada difusão revalida as sessões e a participação em D1. Os frames contêm apenas `conversation` e `version`. Uma invalidação geral usa ID vazio e versão zero. As notificações seguem os commits e podem ser agrupadas. A API continua a ser a fonte de verdade. Se um aviso isolado se perder sem o socket fechar, a sincronização ocorre no próximo evento ou na renovação da ligação (dez minutos). A perda de ligação activa uma recuperação com espera crescente e polling a cada 30 segundos apenas no Omnichannel visível. Sem heartbeat periódico no servidor.

A leitura do histórico não altera o contador. `POST /api/o/:org/read` exige `id` e o cursor da última mensagem recebida. `POST /api/o/:org/resume` exige `id` e `version` da conversa bloqueada. Confirmar o diagnóstico e verificar entregas incertas na Meta antes de reactivar. Ocorre uma nova versão, sem reenfileirar trabalhos anteriores. O takeover impede novos efeitos após a troca de versão. Um POST que já saiu para a Meta não pode ser revogado. Em conversas históricas a migração preserva o modo conhecido porque nem sempre é possível inferir a preferência anterior à falha.

O [plano Free de Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) prevê 100 000 pedidos e 13 000 GB-s por dia. Contar cada ligação, aviso interno, consulta de sessão e leituras e escritas de D1. A [hibernação](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) permite manter sockets ociosos sem duração activa. O dry-run valida o pacote e os bindings. Medir limites efectivos da conta em sandbox autorizado.

### Testes isolados de duas sessões

Em PowerShell, depois do build, usar apenas o Worker de testes no endereço local abaixo. A fixture força a recusa 131030 para uma resposta sintética e não deve ser publicada.

```powershell
npx.cmd wrangler d1 migrations apply DB --local --persist-to .wrangler/live-test
npx.cmd wrangler dev tests/live-worker.ts --local --ip 127.0.0.1 --port 8791 --var BASE_URL:http://localhost:8791 --persist-to .wrangler/live-test
```

Com `playwright-core` disponível no caminho de módulos Node e Edge instalado, executar noutra consola `node tests/live.browser.cjs` e `node tests/fallback.browser.cjs`. Os scripts criam contas e organizações fictícias. O segundo intercepta o temporizador do navegador para ensaiar indisponibilidade do WebSocket sem consumir quota real. Para a suite Vitest com o Worker normal na porta 8789, seguir o [roteiro de integração](SPRINT_02_AGENT_RAG_SCHEDULING.md).

## Sprint 02 · preparação antes de qualquer alteração remota

Ler [arquitectura, riscos e ensaio](SPRINT_02_AGENT_RAG_SCHEDULING.md). O repositório contém placeholders para o UUID e o endereço. Não substituir recursos em funcionamento. O workflow GitHub valida o pacote. Manter a branch local até aprovação e verificar eventuais builds automáticos ligados à main antes de integrar.

- Confirmar conta, plano, Workers AI, Vectorize, D1, Queue, limitador e cron de staging. Partilhar a fila existente por tipo de tarefa. Manter as autorizações TEST_ORG e TEST_PHONE_ID existentes. Não alterar o webhook nem o domínio.
- Conferir o catálogo e quotas da conta. [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) tem 100 000 pedidos/dia e 10 ms CPU por pedido HTTP. [D1](https://developers.cloudflare.com/d1/platform/pricing/) oferece 5 milhões de linhas lidas e 100 000 escritas por dia. [Queues](https://developers.cloudflare.com/queues/platform/pricing/) inclui 10 000 operações diárias. Incluir escrita, leitura, remoção, repetições e índices no cálculo. [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) inclui 10 000 neurons/dia. [Vectorize](https://developers.cloudflare.com/vectorize/platform/pricing/) inclui 5 milhões de dimensões armazenadas e 30 milhões consultadas/mês. Com 1024 dimensões, 4 882 vectores já aproximam o limite de armazenamento. Consultas mensais incluem vectores armazenados mais consultas, vezes a dimensão. Os limites são partilhados entre organizações e serviços da conta. Não aceitar upgrade nem criar custos. O dry-run não mede CPU real.
- Conferir `MAX_DOCS`, `MAX_CHARS`, `DAILY_AI` e binding `VECTOR`. Verificar primeiro se o índice já existe e se a dimensão e a métrica correspondem ao modelo. Executar o bloco seguinte apenas com autorização explícita, num índice novo exclusivo de staging. Criar o índice de metadados antes da primeira ingestão.

```powershell
npx.cmd wrangler vectorize list
npx.cmd wrangler vectorize create bomclique-staging-bge-m3-v1 --dimensions=1024 --metric=cosine
npx.cmd wrangler vectorize create-metadata-index bomclique-staging-bge-m3-v1 --propertyName=base --type=string
```

- Criar um cliente Google Web separado do Better Auth, activar Calendar API e configurar o callback exacto `BASE_URL/api/calendar/callback`. Restringir a utilizadores de teste. Rever [OAuth Web Server](https://developers.google.com/identity/protocols/oauth2/web-server) e os [escopos](https://developers.google.com/workspace/calendar/api/auth) calendar.calendarlist.readonly, calendar.events e calendar.events.freebusy. Usar apenas calendários de sandbox. OpenAI é opcional e requer chave própria e autorização de utilização externa.
- Para primeira configuração autorizada de integrações, introduzir os valores apenas no prompt do Wrangler. Não substituir segredos existentes. MASTER_KEY requer 32 bytes aleatórios em base64, geridos num cofre. Usar `npx.cmd wrangler secret put MASTER_KEY --env staging` e, só para Calendar, os mesmos comandos com CALENDAR_ID e CALENDAR_SECRET. Guardar a chave OpenAI opcional através de Integrações IA.
- Antes de migrar, exportar backup protegido da base autorizada fora do repositório e testar restauro isolado. Rever `npx.cmd wrangler d1 migrations list DB --remote --env staging`. Aplicar, apenas depois de autorização específica, 0002_intelligence, 0003_guards e 0004_operations por ordem com o comando de migração abaixo. Estas migrações são aditivas. Manter 0001 e FAQ. Não voltar a executar seed remotamente.
- Se faltar um binding Free, suspender o deploy e usar o roteiro local. Com todos os recursos e aprovações, validar staging, aplicar migrações e publicar uma versão antes de ligar um perfil ao canal de teste. Medir CPU, ingestão, consultas, escrita D1 e consumo global.
- Para rollback, pausar a automação, suspender a entrada de tarefas e drenar a fila, incluindo tarefas task:, antes de voltar ao Worker anterior que desconhece esse prefixo. Rever execuções incertas e sincronizações pendentes. Preservar as tabelas novas e o índice para reconciliação. O rollback de código não desfaz pedidos, reservas nem eventos. Nunca apagar a base ou o índice como mecanismo de rollback.


Não houve publicação. Execute apenas com autorização e numa conta de teste Free. Pare se alguma operação exigir um plano pago. Conclua primeiro os testes locais do README. Use PowerShell a partir da raiz.

## Validação no GitHub

O workflow de staging executa verificações de tipos, testes e uma simulação do deploy nos pushes para main e nos pull requests. Também pode ser iniciado manualmente em Actions. Não publica nem precisa de credenciais da Cloudflare. A simulação aceita os valores provisórios para validar o pacote. Antes de publicar, `npm run deploy` verifica também o UUID D1, o URL e o ambiente. Essa verificação local não confirma a existência dos recursos ou dos segredos.

## Recursos

```powershell
npx.cmd wrangler login
npx.cmd wrangler whoami
npx.cmd wrangler d1 list
npx.cmd wrangler queues list
```

Confirme que os nomes estão livres. Não reutilize recursos de outros projectos. Para criar os novos recursos

```powershell
npx.cmd wrangler d1 create bomclique-staging
npx.cmd wrangler queues create bomclique-staging
```

Em wrangler.jsonc, substitua apenas env.staging.d1_databases[0].database_id pelo UUID devolvido. Em env.staging.vars.BASE_URL substitua SUBDOMAIN pelo subdomínio workers.dev da conta, sem barra final. Confirme a versão da Graph API suportada pela aplicação Meta e o modelo Workers AI. Mantenha MODE igual a staging. DB, QUEUE, AI e LIMIT já estão declarados. Confirme que o namespace do limitador está livre. Não crie recursos remotos para o ambiente local.

```powershell
npm.cmd install
npm.cmd run check:staging
npm.cmd run typecheck
npm.cmd run check:web
npm.cmd test
npm.cmd run dry
npx.cmd wrangler d1 migrations apply DB --env staging --remote
```

Verifique o tamanho comprimido e os bindings antes de publicar. Não aplique tests/seed.sql em staging.

## Identidade e credenciais

No Google Cloud configure um cliente OAuth Web com origem igual a BASE_URL e URI de redireccionamento **BASE_URL/api/auth/callback/google**. Substitua BASE_URL pelo URL completo. Restrinja o consentimento aos utilizadores de teste. Gere BETTER_AUTH_SECRET aleatório com pelo menos 32 bytes e um VERIFY_TOKEN independente. META_SECRET é o App Secret. META_TOKEN deve permitir apenas a integração prevista. TEST_PHONE_ID é exclusivamente o identificador do número de teste da Meta.

Os comandos de segredos podem criar versões remotas. Execute-os só na fase de publicação autorizada. Introduza valores nos prompts sem gravá-los no histórico.

```powershell
foreach ($key in 'BETTER_AUTH_SECRET','GOOGLE_ID','GOOGLE_SECRET','META_SECRET','VERIFY_TOKEN','META_TOKEN','TEST_PHONE_ID') {
  npx.cmd wrangler secret put $key --env staging
  if ($LASTEXITCODE -ne 0) { throw "Falha em $key" }
}
npm.cmd run deploy
npx.cmd wrangler tail --env staging
```

Entre com Google e crie a organização de teste. Copie o ID mostrado em Equipa, confirme a organização e execute

```powershell
npx.cmd wrangler secret put TEST_ORG --env staging
```

Associe o TEST_PHONE_ID no ecrã WhatsApp e teste a ligação. O teste em staging consulta metadados do número sem enviar texto. O adaptador suporta um único número de teste na configuração inicial.

## Webhook de teste

Configure o callback **BASE_URL/api/webhook** e o mesmo VERIFY_TOKEN na Meta. Subscreva o campo messages. O GET com hub.mode=subscribe, hub.verify_token correcto e hub.challenge deve devolver apenas o challenge. Um POST sem assinatura deve devolver 403. Confira a [referência Meta](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages) antes da validação real. Nunca imprima o URL completo contendo o token em logs.

Configure a FAQ antes de activar o agente. Só com autorização para o teste real, inicie a conversa a partir de um destinatário de teste permitido e use exclusivamente o número sandbox. Confira o histórico após actualizar. Inspeccione falhas sem consultar o texto das mensagens

```powershell
npx.cmd wrangler d1 execute DB --env staging --remote --command "SELECT state, count(*) AS total FROM pending_jobs GROUP BY state"
npx.cmd wrangler deployments list --env staging
```

## Reversão e limpeza

Suspenda o webhook no painel Meta e desactive o agente. Aguarde as chamadas em curso. Confira tentativas unknown no fornecedor antes de qualquer envio manual. Para uma versão anterior compatível com o esquema, substitua VERSION_ID pelo valor confirmado

```powershell
npx.cmd wrangler rollback VERSION_ID --env staging
```

Rollback do Worker não desfaz SQL, mensagens enviadas ou operações na fila. Não reverta para um consumidor incompatível. Antes de migrations posteriores obtenha um backup protegido e teste o restauro em base isolada. Para limpar, desligue a subscrição, revogue tokens e cliente OAuth de teste, confirme o inventário e retenção necessária, e só após aprovação remova pelo painel o Worker de staging, a fila e a base recém-criados, nessa ordem. Nunca altere DNS ou recursos de produção. Para recomeçar localmente, pare o Wrangler e arquive .wrangler/state fora do projecto.
