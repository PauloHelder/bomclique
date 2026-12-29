# Arquitectura da interface

React e TypeScript usam Vite, Tailwind e Lucide. O ponto de entrada src/web/main.tsx controla sessão, organização, página e permissões de navegação. O servidor mantém a autorização. A função api em ui.tsx conserva o contrato HTTP.

- fullscreen e entry centram a autenticação e escolha de organização. O acesso local, o registo e a criação de organização abrem painéis.
- shell combina navegação lateral recolhível, barra superior e conteúdo. Abaixo de 761 px a navegação passa ao rodapé. O dashboard usa totais da API e oculta atalhos de gestão para atendentes.
- settings agrupa o resumo do agente e a tabela de perguntas. Testes, alterações, configuração do WhatsApp e associação à equipa usam o mesmo painel lateral.
- inbox.tsx gere lista, histórico e detalhes opcionais. Até 1100 px os detalhes abrem em diálogo. Em telemóvel a conversa ocupa o espaço da lista. Filtros abrem à direita. A escrita fica no rodapé da conversa. O simulador de whatsapp.tsx mantém o painel lateral. O envio depende do modo humano.
- O painel usa dialog.showModal(), com largura máxima de 440 px, corpo deslocável e acções no rodapé. O navegador gere a contenção do foco. Os erros de gravação ficam dentro do painel.

Os módulos de CRM, agendamentos e automações independentes ainda não existem nesta versão. Os dados de contactos são os do Omnichat.

## Verificação

Executar npm.cmd run check:web, npm.cmd test e npm.cmd run build. A prévia de scripts/preview-local.mjs lê dist e simula apenas parte da API. Para validar todas as gravações, seguir o arranque completo descrito no README.

Verificar com teclado a abertura, Tab, Esc e retorno ao botão. Repetir em ambos os temas, a 360, 768 e 1440 px. Conferir campos obrigatórios, falha do servidor, envio único, preservação do rascunho, paginação e restrições por perfil.

