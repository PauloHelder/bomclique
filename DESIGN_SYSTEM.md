# BomClique — Design System

## 1. Identidade visual

Nome oficial desta implementação: **BomClique**. Identificador técnico: `bomclique`.
Não confundir com o projecto Django existente nem alterar a marca de outros produtos.

O símbolo oficial é o ficheiro `bomclique-logo.png` fornecido por Paulo, constituído
por um C branco, um ponteiro laranja e um fundo azul-marinho. Copiar o ficheiro
original para `public/brand/bomclique-logo.png`, sem redesenhar, recolorir, deformar
ou recriar o símbolo. Usar `object-fit: contain` e manter a proporção original.
Utilizar o mesmo símbolo no favicon (PNG), login, sidebar, cabeçalho mobile e
estados de carregamento apropriados. Para a marca completa, apresentar o
texto **BomClique** ao lado do símbolo, sem alterar o PNG.

## 2. Tokens

As cores primárias são amostras representativas do próprio logótipo. As demais
cores são propostas para a interface, não alterações ao logótipo.

| Token | Light | Dark |
| --- | --- | --- |
| brand-primary | #022F65 | #022F65 |
| brand-accent | #FE7504 | #FE7504 |
| background | #F7F9FC | #0B1423 |
| surface | #FFFFFF | #111F32 |
| surface-raised | #FFFFFF | #162740 |
| text-primary | #14253B | #F1F5F9 |
| text-muted | #53657A | #A8B7CA |
| border | #E1E7EF | #30435A |
| focus-ring | #1766B1 | #79B8FF |
| success | #14734F | #66D3A5 |
| warning | #9A5B00 | #FFCB72 |
| destructive | #B42318 | #FFA6A2 |

- Azul-marinho para identidade, navegação, selecção e acções primárias em light mode.
- Laranja para destaques, indicadores de selecção, acções específicas e ênfase da marca.
- Não usar texto branco pequeno sobre laranja claro; preferir texto escuro e testar contraste.
- Em dark mode utilizar superfícies em azul profundo, texto claro e botões com
  contraste comprovado; não apenas inverter as cores.
- Estados operacionais devem incluir rótulo textual ou ícone além da cor.
- Implementar os tokens com CSS custom properties e integração com o tema do
  Tailwind/shadcn/ui; evitar cores arbitrárias repetidas nos componentes.
- Validar WCAG AA: 4,5:1 para texto normal, 3:1 para texto grande e elementos essenciais.

## 3. Tipografia e densidade

- Inter, ou uma fonte system-ui de fallback; preferir fontes locais ou system-ui.
- Corpo do dashboard: 14px; Omnichat: 13–14px; metadados: 12–13px.
- Títulos de página: 22–24px semibold; títulos de secção: 16–18px semibold.
- Escala de espaçamento: 4, 8, 12, 16, 20, 24, 32px.
- Raio de borda: 6px (inputs), 8px (cards), 12px (dialog/drawer).
- Altura normal de controlos: 36–40px desktop; alvos adequados para toque no mobile.
- Ícones Lucide consistentes de 16–20px, com rótulos acessíveis.
- Sombras discretas; privilegiar bordas, hierarquia e espaço em branco.
- Evitar gradientes decorativos, cards excessivos e grandes títulos repetitivos.

## 4. Layout e componentes

- Shell único: sidebar de navegação, topbar compacta, conteúdo principal.
- Sidebar com logótipo e texto BomClique; identificador do módulo activo; possibilidade de recolher.
- Componentes reutilizáveis: Button, Input, Select, Badge, Avatar, Table, Dialog,
  Drawer, Tabs, Toast, Skeleton, EmptyState, ErrorState, SearchInput, Pagination.
- Formulários: labels visíveis, erros ao lado do campo, estados de loading e sucesso.
- Dashboard: indicadores reais, sem métricas fictícias no frontend.
- Login: composição discreta com símbolo original, marca escrita, título e botão
  de autenticação; sem efeitos que prejudiquem carregamento e legibilidade.

## 5. Omnichat

- Desktop: lista de conversas à esquerda (aprox. 300–340px), chat ao centro,
  painel contextual à direita (360–420px), fechado por defeito.
- Lista: pesquisa, filtros, avatar, nome, excerto, hora e contagem de não lidas.
- Cabeçalho: contacto, canal, estado IA/humano, acções de atendimento.
- Mensagens: bolhas discretas, hora e estado de entrega; mensagens próprias e
  recebidas visualmente distintas sem depender apenas de cores.
- Composer compacto e funcional; envio humano via API autorizada. Transferência
  para humano e pausa do agente claramente visíveis.
- Painel direito: contacto, responsável, estado do agente e histórico; carregar
  apenas a secção solicitada. Não substituir o chat ao abrir ou fechar.
- Preservar rascunho, posição de scroll, foco e contexto da conversa.
- No mobile, navegação entre lista/conversa; painel contextual em drawer sobreposto
  com foco e botão de fechar; no desktop, não bloquear o chat sem necessidade.
- Não apresentar como funcional um módulo ainda não implementado.

## 6. Critérios de implementação

1. Implementar um único tema e componentes partilhados entre todos os ecrãs.
2. Favicon e símbolo oficial devem utilizar a imagem original fornecida.
3. Verificar login e navegação em light/dark, desktop/mobile e teclado.
4. Verificar contraste dos controlos, estados, foco, mensagens de erro e entrega.
5. Verificar que o painel lateral não perde mensagens, rascunho nem contexto.
6. Preservar toda a arquitectura, segurança, testes e requisitos funcionais
   da Sprint 01 Cloudflare-first. Não modificar infraestrutura só por renomear.
7. Substituir referências à marca One Click / UmClique apenas na nova implementação:
   títulos, package name, metadata, manifest (se existir), README e nomes de recursos
   ainda não criados. Não alterar recursos Cloudflare existentes, DNS ou dados
   de organizações sem confirmar a necessidade.
