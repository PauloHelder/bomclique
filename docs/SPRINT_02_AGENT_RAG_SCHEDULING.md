# Sprint 02 · Agentes, conhecimento, vendas e agenda

Base de trabalho `5e55e1c` na branch `sprint-02-ai-rag-scheduling`. A correcção de entrega Meta precede esta branch. O webhook, o login, a configuração de segredos e os identificadores do canal continuam intactos.

## Como reproduzir em máquina local

Usar Node 24 e PowerShell. Instalar as dependências conforme o README. Usar apenas dados sintéticos. `npm run setup` só é necessário num ambiente de desenvolvimento novo sem `.dev.vars`. Não copiar segredos da produção. A porta 8789 e o caminho de persistência abaixo isolam a simulação da base habitual.

```powershell
npm.cmd run typecheck
npm.cmd run check:web
npm.cmd run build
npx.cmd wrangler d1 migrations apply DB --local --persist-to .wrangler/sprint02
npx.cmd wrangler dev --local --port 8789 --ip 127.0.0.1 --var BASE_URL:http://localhost:8789 --persist-to .wrangler/sprint02
```

Noutra consola, com o Worker activo, executar

```powershell
$env:SPRINT_SANDBOX='1'
$env:WORKER_TEST='1'
npm.cmd test
npm.cmd run dry
```

O teste de runtime cria contas e organizações fictícias novas. A suite normal omite esse teste. Não existe script lint dedicado no projecto. O Wrangler local não inicia o cron automaticamente. Para ensaiar a recuperação local iniciar com `--test-scheduled` e usar `curl.exe http://127.0.0.1:8789/cdn-cgi/local/scheduled`. A fila recebe as tarefas logo após o commit, independentemente do cron. Se o Worker já estava aberto durante a aplicação de migrações ou alteração de bindings, reiniciá-lo com o mesmo caminho de persistência.

## A · Provedores e estados

`intelligence.ts` valida a resposta do modelo com Zod e limita chamadas por organização e dia UTC. Em modo local o motor interpreta regras em português, pesquisa lexicalmente e usa envio e calendário simulados. No staging o planeamento usa [Llama 3.3 70B Instruct FP8 Fast](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) e [JSON Mode](https://developers.cloudflare.com/workers-ai/features/json-mode/). O adaptador opcional usa [GPT-5 mini](https://developers.openai.com/api/docs/models/gpt-5-mini) apenas com chave própria e escolha explícita. O modelo de chat é escolhido uma vez por perfil ou herdado da organização. A recuperação semântica usa apenas BGE-M3 na Cloudflare. Com OpenAI seleccionado, perguntas que exigem recuperação podem também passar pelo modelo de embeddings da Cloudflare. Obter o consentimento necessário antes de activar a integração.

O contrato de chat é JSON estruturado, sem streaming de texto parcial para o cliente. Há uma proposta de ferramenta por turno e, para textos longos, uma ronda adicional de selecção de evidência. O servidor decide os efeitos. A geração é deliberadamente restrita a texto de catálogo, modelos de resposta e excertos validados. O suporte real a português e a conformidade do JSON têm de ser medidos no sandbox. A interface mostra os tokens quando o fornecedor os reporta. Os limites predefinidos são 40 operações de IA por dia e organização, 15 turnos por conversa, 5 mensagens recentes de até 180 caracteres e 7 dias de memória auxiliar. O cron limpa a memória e as respostas de execução por lotes. O histórico principal da Sprint 01, contratos e auditoria têm retenção independente.

Credenciais externas são cifradas com AES-GCM, IV aleatório de 96 bits e dados autenticados com versão, organização e finalidade. `MASTER_KEY` é um segredo de 32 bytes codificado em base64. A UI só recebe presença da chave e do consentimento. Substituir a chave no formulário e depois revogar a antiga junto do fornecedor. Remover a chave local não a invalida no fornecedor. Para rodar a chave mestra, desligar e revogar integrações, garantir que não há tarefas pendentes, trocar o segredo e autorizar novamente. Não sobrescrever a chave mestra mantendo dados cifrados sob a versão anterior.

`pending_jobs` conserva entrega e fase de processamento separadas. A aquisição é ordenada por conversa. A mudança de versão ou a tomada humana invalida trabalho antigo. A execução, memória e efeitos locais entram num batch com CHECK de versão, lease, modo e janela. Antes do POST a fila volta a conferir a conversa e fontes. A aceitação guarda a última entrada já recebida para bloquear confirmações prematuras. Só recusas transitórias explícitas permitem repetição. Timeout, resposta ambígua e crash em sending vão para revisão humana. Não iniciar mensagens fora de 24 h. Campanhas e envio de templates ficaram fora do âmbito.

## B · Biblioteca e RAG

A categoria é a chave da base, com correspondência exacta. `FAQ` inclui as perguntas herdadas. Os perfis autorizam no máximo oito categorias. Texto e Markdown ficam em D1 com versão optimista, limite de 30 documentos e 32 000 caracteres por texto. A divisão prefere títulos, parágrafos, linhas e espaços em janelas de até 2 200 caracteres e sobreposição de 300. É uma aproximação de tokens. Os lotes têm até quatro trechos.

`tasks` guarda trabalho durável. A fila transporta somente `task:<uuid>` ou o UUID de uma resposta. O consumidor adquire lease e retoma da última posição persistida. IDs de chunk derivam de organização, documento, versão, posição e modelo. O hash do conteúdo é independente. A versão fica pronta após confirmação dos IDs no índice. As alterações invalidam a versão anterior de imediato e agendam remoção dos vectores antigos. A remoção mantém um registo de controlo sem o corpo do documento. Falhas finais de remoção exigem revisão de tarefas e do índice. Não há deduplicação de embeddings entre versões diferentes.

Modelo [BGE-M3](https://developers.cloudflare.com/workers-ai/models/bge-m3/), [1024 dimensões](https://huggingface.co/BAAI/bge-m3), cosseno. Namespace da organização e [filtro de metadados](https://developers.cloudflare.com/vectorize/reference/metadata-filtering/) por `base` antes da busca. Até seis resultados semânticos, limiar inicial 0,68, combinação lexical e nova validação por organização, categoria, visibilidade, estado e versão em D1. Em caso de falha do índice há pesquisa local limitada. A recuperação não fornece ferramentas ao modelo que lê documentos. Conteúdo administrativo não deve incluir credenciais. Uma heurística de texto por si só não elimina injection. A separação entre planeamento e evidência é a barreira principal. A resposta lexical exige revisão para tabelas, paráfrases e textos extensos. PDF, DOCX e OCR ficam para outra fase.

## C · Agentes e vendas

`profiles` guarda configurações validadas, `assignments` associa no máximo um perfil a cada canal. Sem associação usa-se o agente original e as suas FAQ. Só owner/admin pode gerir o Studio. A validação passa pelo middleware de sessão, membro e origem já existente. As permissões por ferramenta são explícitas e o papel é uma orientação. Um perfil vendedor pode também reservar se as ferramentas estiverem autorizadas. A opção de aprovação encaminha confirmações para a equipa.

`leads` associa oportunidade à conversa e portanto ao contacto existente. O resumo, intenção e dados fornecidos alimentam o turno seguinte. A proposta imutável representa uma linha de serviço, quantidade, preço em cêntimos de Kz, total, condições, versão e validade de 30 minutos. Um pedido referencia essa linha com UNIQUE. Uma resposta afirmativa exacta após aceitação e uma proposta vigente são necessárias. O servidor revalida preço, disponibilidade e versão. Não há cobrança, desconto automático nem transição manual para ganho. O Kanban mostra uma oportunidade por conversa. Carrinhos com vários serviços, negociação aberta e cobrança não estão implementados.

## D · Agenda

A agenda opera em Africa/Luanda, UTC+1. A grelha de 15 minutos cobre duração e margens, dias úteis escolhidos, pausa de uma hora, feriados, antecedência e até dez dias de pesquisa. Um recurso pode ter um calendário externo. O agente propõe até cinco opções e exige escolha e confirmação explícitas. Em caso de múltiplas reservas futuras ambíguas encaminha para a equipa. Os slots têm UNIQUE por organização, recurso e instante. Um batch transaccional revalida versões e cria ou troca todos os slots, reserva, auditoria e tarefa de sincronização. Um conflito reverte também a libertação dos slots antigos.

OAuth Google separado do login. O estado autenticado está associado ao utilizador, organização, PKCE e prazo de dez minutos. O callback consome o estado uma única vez e volta a verificar a administração. O refresh token fica cifrado e o access token é transitório. A integração consulta [FreeBusy](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query) e utiliza [Events](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) com ID determinístico hexadecimal por organização e reserva. Apenas o título administrativo genérico e horários saem para o evento. Em falha ambígua consulta o ID antes de repetir. D1 é a fonte de verdade. A reserva fica local com sincronização pendente ou falhada até verificação. A empresa deve tratar o Calendar como espelho. Agendas que exijam confirmação externa como pré-condição precisam de aprovação humana. A janela entre FreeBusy e a gravação permite conflitos com edições externas. Não existe transacção distribuída, importação de alterações externas nem garantia de disponibilidade externa futura.

## API do Studio

`GET /api/o/:org/studio?section=...` aceita `profiles`, `documents`, `services`, `pipeline`, `agenda`, `integrations` e `diagnostics`. `GET /api/o/:org/context?id=<conversa>` fornece ao atendimento o contexto limitado do painel. O conteúdo integral dos documentos continua reservado à administração.

`POST /api/o/:org/studio` recebe JSON com `op` e os campos da operação. As respostas não incluem credenciais. Usar o Origin da aplicação e cookie de sessão.

| Operações | Campos e comportamento |
|---|---|
| profile, assign | Perfil com tools, bases, active e limites. Atribuição por channel e id, ou main para restaurar. |
| preview, search | profile e input. Preview aceita memory e turns da resposta anterior. Simula efeitos de negócio. No staging pode consumir inferência. |
| document, read | title, category, content, visibility. Para editar incluir id e version. Para eliminar usar deleted. Ler por id. |
| service, stage | name, price inteiro, conditions, duration, description e active. Etapa por id da conversa. |
| resource, booking, sync | rules e calendar autorizado. Reserva com id UUID estável, service, contact, resource, when local, version inicial zero. Reagendamento ou cancelamento usa a versão actual. Repetir sync por id e version. |
| configure, probe | provider, budget e key opcional ou revoke. O teste local não contacta o fornecedor. |
| connect, calendars, disconnect | Iniciar autorização, listar calendários graváveis e revogar. Callback em /api/calendar/callback. |

## E · Resultados e limites verificados

Na branch local passaram typecheck, check:web, 53 testes em cinco ficheiros, build Vite e dry-run staging. Pacote final de 2 790,43 KiB sem compressão e 492,52 KiB gzip. O Worker de testes usou a porta 8789 e D1 isolada. Nenhum recurso remoto foi criado.

| Etapa | Evidência | Ainda por verificar |
|---|---|---|
| A | Isolamento e cifra de chaves, erro de dimensão, quota, falha de fornecedor, preservação dos testes de entrega Meta | Inferência real, latência, tokens, preços e capacidades na conta |
| B | Duas empresas com informação incompatível, capítulos longos, pesquisa lexical, filtros simulados, edição, eliminação, tentativa de injection e convergência do índice simulada | BGE-M3 e Vectorize reais, calibração de relevância e tempo de propagação |
| C | Pedido único, preço alterado, confirmação prematura, recepção duplicada, documento retirado antes de retry, permissões e Playground sem escrita comercial | Entrega no telemóvel, avaliação linguística de diálogos livres e aprovação humana operacional |
| D | Colisão de slots, buffers, ocupação, reserva, reagendamento, cancelamento, timeout após criação, OAuth expirado e replay com transporte simulado | Consentimento e conta Google reais, calendário partilhado, conflitos externos |
| E | Wrangler local com sessões, duas contas, negação de acesso cruzado, D1, Queue, venda, reserva e envio fake. Edge headless com duas organizações, desktop e 390 px, sete módulos sem overflow horizontal da página | Revisão humana visual, acessibilidade completa, carga e quotas de conta |

Limites conhecidos do MVP incluem selecções iniciais de até 50 serviços, 100 contactos, 150 marcações e 40 perfis, horário semanal comum aos dias seleccionados, indisponibilidade por dia inteiro e um intervalo diário. A simulação de calendário é volátil, a reserva em D1 persiste. O consumo no painel é operativo, não uma factura. Leituras de fila adquiridas, tokens reportados, consultas e dimensões não equivalem a todas as operações cobradas. Rever também o painel Cloudflare. A execução remota continua condicionada à aprovação, à substituição dos placeholders e à confirmação dos limites. Não usar dados reais nos ensaios.

## Roteiro para Paulo e Elibra

1. Paulo inicia o Worker isolado e cria uma conta local, a organização Sorriso Prime e o canal fictício indicado no ecrã WhatsApp. Elibra cria uma conta separada e a empresa Horizonte. Não usar as organizações demo partilhadas da seed para provar autorização.
2. Paulo cria Limpeza a 25 000 Kz, duração 30 minutos, condições sem desconto. Cria o recurso Ana com margem de 15 minutos, pausa às 12 h e calendário simulado. Elibra usa o mesmo nome de serviço a 12 000 Kz noutra empresa.
3. Em Conhecimento guardar dois textos na categoria Prime com horário de atendimento e condições. Em FAQ guardar “Qual é o horário?” e “Das 8h às 18h”. Na outra empresa usar “Das 9h às 17h”. Actualizar até pronto, pesquisar, editar e eliminar. Confirmar que o texto desaparece de imediato e que a outra organização não é afectada.
4. Criar perfil Vendedor activo, bases FAQ e Prime, ferramentas de consulta, venda e agendamento autorizadas, sem aprovação obrigatória no ensaio. Seleccionar o perfil no canal. No Playground experimentar a sequência abaixo e verificar que não aparece pedido nem reserva reais.
5. Em WhatsApp local simular, uma de cada vez, “A que horas abrem?”, “Tenho interesse em Limpeza”, “Quanto custa?”, “Comprar 2”, “Sim”, “Sim”. Aguardar cada resposta. No Pipeline verificar um pedido de 50 000 Kz com pagamento pendente.
6. Simular “Quero agendar”, “1”, “Sim”, depois “Quero reagendar”, “2”, “Sim”, “Cancelar”, “Sim”. Conferir horários em Luanda, estado simulado e libertação de slots. Tentar reservar a mesma hora em duas janelas. Só uma gravação deve vencer.
7. Elibra verifica o painel do contacto e as fontes na organização autorizada, tenta aceder ao Studio de outra empresa e confirma 403. Assumir atendimento durante o processamento e conferir que não sai nova resposta automática. Testar limites baixos e confirmar intervenção humana.
8. Só depois de autorização separada para staging, verificar a lista em [Deploy](DEPLOY_CLOUDFLARE.md). Recolher evidência sanitizada de recuperação real em português, entrega no telefone de teste e um único evento Google criado, movido e cancelado. Conferir quota antes e depois. Parar se surgir cobrança, fuga entre organizações, entrega incerta ou duplicação.
