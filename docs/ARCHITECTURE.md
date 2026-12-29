# Arquitectura

Um Worker serve a SPA e a API Hono. Better Auth usa o [adaptador Drizzle](https://better-auth.com/docs/adapters/drizzle) em SQLite D1. O login local usa email e palavra-passe. Em staging apenas Google está configurado. O navegador envia o cookie de sessão. As mutações exigem origem igual a BASE_URL, excepto o webhook autenticado por HMAC. O limite por IP é local a cada ponto de presença. As respostas da API usam no-store.

O identificador no caminho /api/o/{org}/ é sempre cruzado com a conta da sessão. Os perfis owner e admin configuram o atendimento. Só owner concede admin. Agent acede ao painel e ao atendimento. A selecção da organização fica em memória. A chave composta das relações protege o isolamento. As pesquisas globais restringem-se a identidade, associação, número empresarial único, IDs únicos de jobs e reconciliação. Nenhum token de canal é devolvido pelo painel.

## Fluxo

1. O webhook verifica X-Hub-Signature-256 nos bytes originais e valida o envelope. O phone_number_id determina a organização. A identidade WhatsApp pode existir sem E.164.
2. Um [batch D1](https://developers.cloudflare.com/d1/worker-api/d1-database/) grava evento, contacto, identidade, conversa, mensagem e eventual job. Uma colisão no evento reverte o lote. Estados actualizam mensagens existentes sem enfileirar. Media solicita atendimento humano.
3. Depois do commit publica-se apenas o ID. Se a publicação falhar o job permanece elegível. A cada cinco minutos o Cron examina até oito jobs vencidos, incluindo publicações sem consumo. A fila pode entregar duplicados. O claim exige ready e atribui um identificador exclusivo à tentativa. D1 é a referência persistente.
4. A pesquisa usa a primeira palavra relevante normalizada de cada pergunta e no máximo cinco candidatos. A IA escolhe apenas um índice. Só o texto da FAQ correspondente pode ser enviado. A resposta autorizada deve ser revista por um administrador. O modelo recebe até três excertos de 120 caracteres, perguntas limitadas e contexto administrativo. A previsão local exige correspondência lexical. O limite inicial de staging é 40 chamadas por organização por dia UTC, oito tokens de saída e espera de oito segundos. O timeout interrompe a espera, mas pode haver consumo remoto. Sem correspondência, quota ou modelo disponível a conversa passa para humano.
5. Uma mudança de atendimento incrementa a versão. O consumidor verifica versão, modo e janela de 24 horas no início e na reserva de envio. O commit de sending é o limite de concorrência. Uma chamada já reservada pode terminar depois do takeover. Uma rejeição explícita permite até três tentativas com atraso exponencial. Timeout, falha de rede ou resultado incerto ficam em unknown e exigem conferência manual. A expiração da reserva sem resultado também bloqueia reenvio. O estado accepted representa a aceitação pelo fornecedor. Apenas callbacks avançam a entrega real.
6. O Omnichat consulta 30 conversas e 40 mensagens por página, com actualização manual. A leitura é partilhada na organização. Cada rascunho fica em memória enquanto o módulo estiver aberto. O painel detalhado consulta a API ao abrir.

## Operação e limites

Referências consultadas para o plano Free, sujeitas a alteração

- [Workers](https://developers.cloudflare.com/workers/platform/limits/) indica 100 000 pedidos/dia, 10 ms de CPU por pedido e 50 subpedidos.
- [D1](https://developers.cloudflare.com/d1/platform/pricing/) indica cinco milhões de linhas lidas e 100 000 escritas/dia, com [500 MB por base](https://developers.cloudflare.com/d1/platform/limits/).
- [Queues](https://developers.cloudflare.com/queues/platform/pricing/) inclui 10 000 operações/dia e [retenção de 24 horas](https://developers.cloudflare.com/queues/platform/limits/). Uma entrega simples normalmente consome escrita, leitura e remoção.
- [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) inclui 10 000 neurónios/dia por conta. O limite lógico de chamadas não garante essa quota.

Monitorizar CPU activa e erros no painel Workers, operações totais nas métricas Queues e leituras/escritas no D1. O código regista duração HTTP, identificador, estado, tentativas, operações de publicação/consumo e linhas dos batches. Estes registos são parciais. Não somar wall time como CPU. Evitar guardar headers, URLs de challenge, tokens ou corpos em logs. Medir custo do login, lotes de webhooks e tamanho comprimido do Worker antes de staging. Não activar facturação automaticamente.
