# Staging em workers.dev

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
