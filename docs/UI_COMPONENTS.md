# Componentes da interface

Importe controlos de src/web/components/ui/controls.tsx e padrões de patterns.tsx. ui.tsx reúne Brand, Theme, Avatar e a comunicação com a API.

| Componente | Utilização e estados |
| --- | --- |
| Button, IconButton | Usar primary para confirmar, outlineBtn para acções secundárias e error para eliminar. O botão de ícone exige título. Há estados de foco, hover e desactivado. |
| Input, Select, Textarea, SearchField | Incluir label ou nome acessível. Aplicar required, maxLength, readOnly e disabled conforme a operação. |
| Card, KPI, Distribution | Agrupar conteúdo, representar uma contagem e apresentar percentagens com rótulos. Mostrar Skeleton durante a consulta e EmptyState para total zero. |
| Badge, Avatar | Texto e indicador de estado com variante active. O avatar mostra iniciais. |
| DataTable, Pagination | Colunas com cabeçalhos únicos, linhas com id estável, oito linhas por página. Limites desactivam o botão correspondente. |
| Modal, Offcanvas | Diálogo central e painel à direita. Usar título descritivo. Fechar com Esc ou botão de fecho. locked impede fecho durante o envio. |
| DrawerForm | Passar título, submit, campos e save assíncrono. trigger muda o botão de abertura. secondary e disabled controlam apresentação e acesso. onOpen reinicia conteúdo. keepOpen mantém a pré-visualização. Em erro, conservar campos e mostrar ErrorState. |
| Dropdown, Tabs | Expandir informação com details ou alternar vistas com botões de selecção exclusiva. |
| Breadcrumb, Palette | Indicar página e pesquisar destinos autorizados com Ctrl+K ou Cmd+K. Enter abre o primeiro resultado. |
| Toast, ErrorState, EmptyState, Skeleton | Informar resultado, erro, ausência de dados ou carregamento. Notificações desaparecem em seis segundos e podem ser dispensadas. |
| Brand, Theme | Logótipo com nome de reserva e alternância do tema claro ou escuro. |

Os formulários administrativos usam DrawerForm. No WhatsApp, MessageBar permite escrever no rodapé, inserir emojis, enviar com Enter e criar linhas com Shift+Enter. Channel apresenta o simulador em Offcanvas. A pesquisa de páginas na Palette é um filtro imediato sem submissão. O botão Cancelar descarta a edição, excepto rascunhos de mensagens que permanecem na memória enquanto o Omnichat estiver montado.

