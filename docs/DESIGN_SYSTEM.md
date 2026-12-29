# Sistema visual do BomClique

A referência actual está em src/web/style.css. Este guia actualiza as escolhas visuais do guia inicial da raiz. Os valores seguintes correspondem aos temas claro e escuro. Uma única cor vale para ambos.

| Token CSS | Claro | Escuro | Utilização |
| --- | --- | --- | --- |
| --primary, --accent | #F36B21 | igual | Acção principal e selecção |
| --primary-hover | #DB5815 | igual | Botão sob o ponteiro |
| --primary-light | #FFF1E8 | #422C21 | Fundo seleccionado |
| --secondary | #104C5C | igual | Identidade secundária |
| --button, --on | #104C5C, #FFF | #9FDDE9, #10252A | Indicadores e contadores |
| --ink | #160C05 | igual | Texto sobre laranja |
| --background | #F7F8FA | #10171D | Página |
| --card, --raised | #FFF, #FFF | #19232C, #202E39 | Superfície e campos |
| --border | #E9EBEF | #34434F | Divisores |
| --foreground | #212529 | #F2F5F7 | Texto |
| --text-secondary, --muted | #6B7280, #626976 | #B4BFCA, #B4BFCA | Referência e texto auxiliar com contraste reforçado |
| --positive, --caution, --danger, --info | #16C784, #EAB308, #DC2626, #3B82F6 | iguais | Sinais acompanhados por texto |
| --success, --warning, --destructive | #08744C, #855900, #C51F24 | #66D3A5, #FFCB72, #FFA6A2 | Mensagens legíveis |
| --ring | #104C5C | #FF985E | Foco por teclado |
| --shadow | 0 2px 4px #16242B06 | igual | Cards |
| --overlay | #0B1B2C66 | #0009 | Fundo modal |

Inter é a primeira opção local, seguida de Segoe UI e da fonte do sistema. Corpo de 13 px, títulos de página de 24 px, títulos de cartões de 14 px e ícones Lucide de 16 px. Ícones de métricas usam 20 px.

--space define 16 px de intervalo e preenchimento. --radius define 6 px. --control define 36 px. As linhas de tabela têm pelo menos 44 px. --rail e --mini definem 230 e 64 px. --bar define 56 px. A animação lateral respeita a preferência por movimento reduzido.
