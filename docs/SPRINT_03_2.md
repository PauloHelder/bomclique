# Sprint 03.2 · Agente conversacional

O Playground e os canais Meta e Evolution usam o mesmo motor. A simulação mantém o estado apenas durante a conversa e não grava vendas ou marcações. A personalidade é opcional no perfil existente. Não há migrações nem alterações a webhooks ou credenciais.

## Como verificar

1. Configure um perfil activo com nome, tom, personalidade, instruções, objectivos e as ferramentas pretendidas. Experimente «Saudações» e «Muito obrigado». O agente responde localmente, sem pesquisar documentos ou gastar chamadas de IA.
2. Pergunte «Saudações, a que horas abrem?» e depois «E ao sábado?». Com a tabela do Bom Sorriso indexada, confira os horários, as condições e as fontes. O motor valida o texto factual antes de acrescentar a apresentação ou uma pergunta. A fila volta a verificar a FAQ ou a versão do documento antes do envio.
3. Com um perfil de vendas, pergunte «Quanto custa?» e indique um serviço do catálogo. Aceitar a sugestão de preparar uma proposta apenas apresenta a proposta. A venda exige outra confirmação explícita após a entrega, com preço e versão válidos.
4. Com agenda configurada, peça uma marcação, escolha um horário e diga «Obrigado». Confirme com «sim». A mensagem social deve preservar a escolha. Repetir a confirmação não cria outra reserva.
5. Peça para falar com uma pessoa. Verifique o aviso, o motivo no Omnichannel e que novas mensagens ficam para a equipa até à retoma manual. No Playground, use **Limpar conversa** para recomeçar.

## Limites

O classificador recebe até cinco mensagens anteriores de 180 caracteres cada. No WhatsApp, lê apenas a conversa da organização nas últimas 24 horas. O estado do atendimento é recuperado por até sete dias de inactividade e fica associado à organização e ao perfil. Permanecem os limites de turnos e o orçamento diário de IA por organização.

## Identidade comercial e horários

Em **Perfis**, defina o nome do assistente e o nome comercial da empresa atendida em campos separados. Por exemplo, use «Lia» e «Clínica Bom Sorriso». Quando o nome comercial fica vazio, a apresentação omite a empresa. O nome da organização interna nunca é usado como substituto.

No Playground, teste «Saudações, qual é o horário?» e depois «E nos feriados?». A apresentação aparece uma vez. Os horários em tabela são convertidos localmente em frases e revalidados contra as fontes, sem uma chamada adicional ao modelo. Se uma FAQ formatada mudar entre tentativas de envio, a fila bloqueia a resposta anterior.

## Horários de atendimento

Para uma pergunta directa como «Saudações, qual é o horário de atendimento?», o motor consulta o D1 sem pedir ao modelo que classifique a intenção ou reescreva a tabela. Verifica organização, bases do perfil, visibilidade, versão e indexação. Compara os intervalos e condições por dia e valida as frases contra a fonte seleccionada. As regras de marcação e confirmação continuam separadas.

Para facilitar a validação, use uma tabela com as colunas **Dia** e **Horário**, uma linha por dia ou intervalo de dias e as condições na mesma linha. O motor encaminha horários incompatíveis, incompletos ou com condições que não consegue interpretar com segurança.

| Diagnóstico | Significado |
| --- | --- |
| `search_empty` | Não encontrou uma fonte relevante na pesquisa autorizada. |
| `model_rejected` | A resposta gerada ou as citações falharam a validação. |
| `schedule_ambiguous` | Os horários são incompatíveis ou insuficientes. |
| `permission` | O perfil, horário de actividade ou permissões impedem a consulta. |

Teste a pergunta com e sem saudação no Playground e no WhatsApp simulado. A apresentação pode variar com a memória da conversa. A resposta factual deve manter os mesmos dias, horas e condições.
