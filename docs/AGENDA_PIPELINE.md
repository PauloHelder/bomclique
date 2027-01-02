# Agenda, perfis e Pipeline

## Configurar o atendimento

1. Registe os itens em Serviços. Um produto sem duração, como Yogurte Caseiro, fica fora das opções de marcação. Uma consulta precisa de duração positiva em múltiplos de 15 minutos.
2. Em Agenda, edite o profissional e escolha os serviços que pode executar. Configure horário, pausa, margem, antecedência, feriados e calendário.
3. Em Perfis, pesquise e seleccione as bases, os itens e os profissionais. Mantenha apenas as ferramentas necessárias. Para o agente da Clínica Bom Sorriso, escolha Consulta Geral e os profissionais da clínica. Para a loja, escolha Yogurte Caseiro e deixe os profissionais vazios.
4. Atribua cada perfil ao respectivo canal e verifique as respostas no Playground.

Uma lista vazia não concede acesso. A opção «Acesso a todos, incluindo futuros» é explícita e fica guardada como `"*"`. Perfis e regras anteriores sem os novos campos mantêm o acesso que tinham. Uma edição parcial preserva as listas omitidas. As bases continuam a ser uma lista de categorias, incluindo FAQ quando seleccionada.

## Marcar e reagendar

Experimente «Agendar Consulta Geral amanhã de manhã», «Mais horários», «À tarde», «Outro profissional» ou «Com Ana». Também pode indicar uma data em DD/MM/AAAA ou AAAA-MM-DD. Os horários usam Africa/Luanda. Cada página contém até cinco vagas. A mesma hora com profissionais diferentes corresponde a vagas distintas. O histórico das opções fica limitado à procura actual e aos limites da conversa.

A escolha pelo número refere-se à última página apresentada. O agente pede confirmação explícita. Antes de reservar volta a verificar permissões, serviço, profissional, disponibilidade local e calendário. O Playground simula o calendário externo e não cria reservas. O limite de pesquisa é de dez dias por consulta, até 180 dias no futuro. Uma data explícita restringe a pesquisa ao próprio dia.

## Pipeline

A marcação em curso passa a Agendado após confirmação. Uma remarcação actualiza a data e o profissional. O cancelamento confirmado passa a Cancelado. O operador regista Atendido ou Não compareceu no Pipeline. Para libertar uma vaga é preciso cancelar a reserva na Agenda ou pelo fluxo de confirmação.

Uma venda e uma marcação podem coexistir. Uma venda confirmada mantém a etapa comercial e mostra o estado da marcação no cartão. Só a confirmação de um pedido cria uma venda. A mudança de profissional entre calendários gera uma tarefa de sincronização que confirma o evento de destino antes de retirar o evento anterior.

## Migração e revisão

A migração incremental `0010_booking_pipeline.sql` adiciona campos e índices no D1. Liga reservas antigas à conversa apenas se o contacto tiver uma única conversa na organização. Reservas sem correspondência inequívoca continuam acessíveis na Agenda. As reservas feitas pelo agente registam a conversa de origem.

Aplicar a migração antes da publicação do Worker após revisão. Mantêm-se a fila existente, o D1 e as integrações já configuradas. Não são necessários novos serviços.
