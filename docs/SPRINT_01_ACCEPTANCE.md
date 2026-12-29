# Aceitação da Sprint 01

Estado parcial. O ambiente impediu o acesso ao registo npm com EACCES. A instalação completa e o runtime Workers ficaram bloqueados. Para os testes foram utilizadas cópias locais de dependências de desenvolvimento, Node 24.14.1, Vitest 4.1.8, Vite 8.0.10 e TypeScript 6.0.3. Revalidar com versões resolvidas pelo package.json.

| Critério | Evidência e pendências |
|---|---|
| Login e logout | Teste de integração escrito e não executado. Verificar também sessão expirada e callback Google. |
| Isolamento | SQLite rejeitou FK cruzada e o domínio bloqueou alteração de organização autorizada. Acesso HTTP cruzado pendente. |
| Webhook válido e inválido | Teste de corpo bruto com HMAC, assinatura inválida e persistência passou. |
| Duplicação | Repetição de evento produziu apenas um registo de cada entidade. |
| Falha antes e depois do commit | Rollback e recuperação de publicação simulada passaram. |
| Concorrência | Dois consumidores simulados resultaram numa única tentativa. Repetir em workerd. |
| FAQ | Sorriso Prime respondeu ao horário e transferiu a questão desconhecida. |
| Pausa e retoma | Testados agente inactivo, versão antiga, pausa durante geração e envio já iniciado. |
| Falhas | Testados janela expirada, rejeição explícita, timeout e crash em sending. |
| Inbox | Build e verificação de tipos web passaram. Interacção visual e envio manual pendentes. |
| Media e entrega | Media sem job, confirmação de leitura e protecção contra regressão de estado passaram. |

Resultado local de npm test com 16 testes aprovados, incluindo dois de contraste de tokens e um teste adicional de alteração da organização do canal. Um teste de integração separado foi ignorado por não haver Wrangler. O adaptador de testes usa SQLite em memória, lote transaccional e fila simulada. Não mede a concorrência distribuída. As 24 consultas estáticas da API foram preparadas contra SQLite. O typecheck integral parou em TS2688 por falta de @cloudflare/workers-types e o dry-run parou ao invocar wrangler. Não há medição de CPU, teste real da Meta, Workers AI ou deploy.

## Verificação antes de aceitar

1. Siga o README, execute a suite de integração e confirme 401 após expirar uma sessão de teste local. Teste os três perfis. Confirme que uma conta agent não consegue escrever configurações.
2. Nos dois temas a 375 e 1440 px, navegue por teclado. Verifique labels, foco visível, login, menu, estados de erro, contraste sobre bolhas e alvos de toque. O conjunto de componentes é uma adaptação nativa parcial ao padrão shadcn/ui. O PNG oficial não estava na pasta.
3. Abra uma conversa longa, carregue páginas anteriores, escreva um rascunho e abra o contacto. Confira texto, posição e foco após fechar e ao alternar conversas. Verifique o modal mobile com Escape. O rascunho não sobrevive à saída do módulo.
4. Execute os passos de staging autorizados. Meça CPU, custo por mensagem, quotas, falha de publicação e estado incerto. Não habilite tráfego real até validar os fornecedores, a versão Graph, as políticas de retenção e o tratamento de dados.
5. Limites conhecidos incluem uma ligação Meta de teste por ambiente, pesquisa lexical simples, lista administrativa de até 50 FAQs, confirmação manual para envios incertos e ausência de armazenamento de callbacks que cheguem antes do ID externo. O painel não tem reconciliação automática com a Meta.
