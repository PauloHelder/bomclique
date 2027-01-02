# Sprint 03 · WhatsApp multicanal

## Preparação da plataforma

1. Reveja a migração incremental [0006_channels.sql](../migrations/0006_channels.sql). Faça uma cópia da D1 antes de qualquer aplicação remota. Em desenvolvimento use `npm run db:local`. Em staging, só após aprovação, aplique as migrações D1 pendentes antes de activar o novo Worker. Não execute seed em staging.
2. O canal `main` conserva o ID, as identidades, o histórico, o agente e a fila. Em staging usa `TEST_ORG`, `TEST_PHONE_ID`, `META_TOKEN`, `GRAPH_VERSION`, `META_SECRET` e `VERIFY_TOKEN`. A aplicação Meta continua a usar `/api/webhook` com HMAC. Outros IDs Meta devem pertencer à mesma aplicação. O token de cada número adicional é introduzido na gestão do canal.
3. Configure `BASE_URL` com a origem pública HTTPS do Worker. Mantenha `MASTER_KEY` como secret do Worker, com 32 bytes aleatórios em base64. Reutilize a chave já usada pelas integrações. Alterá-la sem recifrar os dados impede a leitura das credenciais existentes.
4. O administrador da plataforma define `EVOLUTION_URL` como uma única origem HTTPS aprovada, por exemplo `https://wa.example.com`, sem barra final, porto, caminho ou credenciais. Confirme propriedade, TLS e resolução DNS pública, incluindo CNAME, A e AAAA. Não use DNS controlado por clientes, endereços privados, redes internas nem serviços de redireccionamento. O Worker usa fetch público, restringe o destino à origem fixa, recusa IPs literais e não segue redirects. A confiança no DNS desse domínio permanece uma dependência operacional. A mudança de origem interrompe as rotas existentes para evitar enviar chaves a outro host.
5. Defina `CHANNEL_ROUTES` como JSON privado da plataforma. Exemplo com dados fictícios

   ```json
   {"evo:Loja":"org-a","evo:Suporte":"org-b","1234567890":"org-a"}
   ```

   Cada chave representa uma instância Evolution ou um ID de número Meta autorizado para uma organização. Reserve a linha Meta de teste para o canal principal. Não reutilize identificadores nem transfira números entre fornecedores. O nome da instância aceita letras ASCII, dígitos, hífen e sublinhado.
6. Guarde segredos nas configurações protegidas do Worker. Nunca no repositório, capturas de ecrã ou logs. A chave da instância e o segredo do webhook são cifrados em D1 com AES-GCM e contexto de organização, canal e finalidade. Desactive logs de corpos e cabeçalhos no servidor Evolution e no proxy, pois os eventos podem incluir credenciais.

## Associar uma instância Evolution 2.3.7

1. Na Evolution externa prepare uma instância dedicada e uma chave limitada a essa instância. Confirme que a versão instalada permite cabeçalhos personalizados no webhook. Se o proxy remover o cabeçalho, mantenha o canal desactivado até configurar um gateway que autentique a origem e preserve o segredo.
2. Como proprietário ou administrador abra **WhatsApp → Adicionar canal → Evolution API**. Confira o servidor, indique o nome, a instância, o número de apresentação e a chave. Seleccione um agente activo de **Agentes IA**, confirme consentimento e guarde. O número de apresentação é informativo. O encaminhamento usa o identificador autorizado.
3. Em **Gerir canal** use **Testar acesso**. O estado vem de `GET /instance/connectionState/{instância}`. Para uma sessão fechada use **Obter QR Code** apenas por iniciativa do responsável. O QR de `GET /instance/connect/{instância}` aparece temporariamente, desaparece ao fechar o painel ou após 45 segundos e não é guardado. Não partilhe o QR.
4. Para provisionar uma instância nova, reserve primeiro a rota e defina temporariamente o secret opcional `EVOLUTION_CREATE_KEY` com autorização de criação. Guarde uma chave exclusiva para a nova instância. Use **Criar instância** apenas se ela ainda não existir. A operação explícita chama `POST /instance/create` com `WHATSAPP-BAILEYS` sem importar histórico. Retire o secret de criação após provisionar. Em caso de timeout confirme o resultado no servidor antes de repetir.
5. Confirme **Configurar webhook** apenas se puder substituir o webhook existente. A operação usa `POST /webhook/set/{instância}` com URL única `/api/evolution/{id interno}`, cabeçalho `x-bomclique-secret` e eventos `MESSAGES_UPSERT`, `MESSAGES_UPDATE`, `CONNECTION_UPDATE`. O QR é solicitado directamente. Não se subscreve a eventos de QR nem de histórico. O segredo nunca é apresentado na interface.
6. Teste novamente o acesso. Com autorização do destinatário, peça uma mensagem de texto individual e confira **Recepção**, o canal no Omnichat e a evolução da resposta. O envio usa `POST /message/sendText/{instância}` com `number` e `text`. Um teste de acesso não envia mensagens. Aceite HTTP não comprova entrega.

Contratos consultados na [versão 2.3.7](https://github.com/evolution-foundation/evolution-api/releases/tag/2.3.7), incluindo [instâncias](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/controllers/instance.controller.ts), [webhook](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/integrations/event/webhook/webhook.controller.ts) e [eventos WhatsApp](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts). A instalação externa precisa de validação manual antes de produção.

## Operação e diagnóstico

- Cada conversa conserva o seu canal. Em **Agentes IA** e **WhatsApp** a associação usa a mesma tabela de assignments. A preferência de atendimento permanece quando o transporte falha.
- Estados de envio incluem aceite, enviado, entregue, lido, falha e resultado incerto. Callbacks antecipados são conciliados pelo ID de mensagem por canal. Os recibos temporários são limpos em lotes após sete dias. Duplicados não repetem envios.
- Para Meta 190 renove o token. Para 131030 autorize o destinatário de teste. Para 131031 solicite revisão da conta à Meta. Não transfira uma linha para contornar restrições. Corrija o problema, teste o acesso e confirme a reactivação do canal e, se necessário, da conversa. Após entrega incerta verifique primeiro a mensagem no fornecedor. Nunca há replay automático de uma entrega incerta.
- Desactivar cancela trabalho pendente e preserva histórico. Não termina a sessão externa nem pode retirar uma chamada já enviada. Revogue chaves no fornecedor se houver suspeita de exposição.
- O MVP Evolution aceita apenas texto individual com JID telefónico. Grupos, status, mídia, IDs LID sem telefone, mensagens próprias e importação de histórico ficam fora da IA. O atendimento responde a conversas iniciadas pelo contacto na janela de 24 horas. Respeite consentimento e pedidos de saída. Não use para campanhas não solicitadas.
- Evolution com Baileys é uma modalidade não oficial. Há risco de bloqueio, desconexão, perda de eventos, alterações de protocolo e exposição de dados ao operador externo. Reveja permissões, retenção, privacidade, backups e limites da Cloudflare Free. Não há failover entre fornecedores.

## Verificação local

Use `npm run typecheck`, `npm run check:web`, `npm test`, `npm run build` e `npm run dry`. Para incluir o teste de integração siga o [README](../README.md) com D1 local descartável e `WORKER_TEST=1`. Testes automatizados usam dados fictícios, simulador e mocks. Não forneça chaves reais.
