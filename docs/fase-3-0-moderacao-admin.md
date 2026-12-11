# Fase 3.0 + 3.1 — Moderação, antifraude e painel administrativo

Branch: `feature/fase-3-0-moderacao-admin` (a partir de `463414b`, Fase 2.9).

## Decisões do responsável (2026-12-09)

- As fases 3.0 (denúncias, disputas, moderação e antifraude) e 3.1 (painel administrativo mínimo) foram **unificadas**.
- O painel administrativo é **web e separado** (`apps/admin`). Ele não entra no app publicado.
- Avaliação denunciada ou contestada **continua visível até a decisão**. Se a denúncia for procedente, a avaliação é ocultada com o motivo registrado. Nada é apagado.
- O bloqueio **impede novos contatos**. As solicitações em aberto continuam e podem ser canceladas pelo fluxo normal.
- (2026-12-10) A avaliação recebida **continua oculta para quem foi avaliado**, como na política de `avaliacoes-bidirecionais.md`.
- (2026-12-10) **Não há contestação direta de avaliação**, porque ninguém contesta uma nota que não vê (modelo parecido com o de apps de transporte). No lugar:
  - quem se sente prejudicado **denuncia o atendimento** ("Denunciar participante");
  - se a denúncia for procedente, **a avaliação que o denunciado deu nesse atendimento deixa de contar** na reputação de quem denunciou (B4), sem nunca revelar a nota;
  - quem recebe uma sanção vê o motivo e pode **pedir revisão da sanção** (B4).

## Por que é bloqueante para a App Store

O app já exibe conteúdo gerado por usuários: nomes, "Sobre" do prestador e comentários das avaliações. A diretriz 1.2 da Apple exige, para esse caso:

- filtro de conteúdo impróprio;
- denúncia;
- bloqueio de usuários abusivos;
- atuação em prazo adequado;
- contato publicado.

## Princípios

- **Trilha imutável:** denúncias, decisões e ações administrativas são gravadas só por inserção (append-only). Ocultar não apaga, e toda reversão é uma nova decisão.
- **Decisão motivada:** toda decisão exige um motivo escrito de pelo menos 20 caracteres e registra quem decidiu.
- **Privacidade:**
  - quem denuncia nunca é revelado ao denunciado;
  - o admin vê só o contexto necessário, sem senha, token ou telefone completo;
  - acesso a dados identificáveis dentro de um caso fica registrado na auditoria;
  - o anonimato agregado das avaliações se mantém.
- **Sem punição automática:** os sinais de fraude só abrem casos para análise humana.
- **Admin separado:**
  - o papel de administrador é concedido por script SQL revisado, executado pelo responsável;
  - não há rota de autopromoção;
  - a API confere a concessão ativa a cada requisição;
  - ser cliente ou prestador não dá nenhum acesso administrativo.

## Blocos

### B1 — Fundamentos de administração e auditoria (API, migration 1)

- `AdminGrant`:
  - campos: usuário, motivo, data de concessão e data de revogação;
  - `AdminGuard` valida a concessão ativa a cada requisição.
- `AdminAuditLog`:
  - campos: ator, ação, tipo e id do alvo, motivo, metadados sem dados pessoais e data;
  - o usuário de runtime só pode inserir e ler, sem UPDATE/DELETE. Essa mudança de permissão exige autorização própria.
- Rotas `/admin/*` com rate limit próprio.
- A origem do painel entra em `CORS_ORIGINS` da homologação. A alteração do `.env.homologacao` exige autorização.

### B2 — Denúncias (API, migration 2)

- `Report`:
  - **alvo:** perfil do prestador, avaliação ou usuário (no contexto de uma solicitação);
  - **motivo:** conteúdo ofensivo, golpe/fraude, avaliação falsa, assédio, serviço não prestado ou outro;
  - **detalhes:** até 1000 caracteres;
  - **status:** aberta, em análise, procedente ou improcedente.
- **Contestação de avaliação:** retirada em 2026-12-10 (ver decisões). A migration já aplicada ainda aceita `REQUEST_REVIEW`/`REVIEW_DISPUTE` nos CHECKs, mas a API e o app não usam mais esses valores.
- **Limites:**
  - uma denúncia aberta por denunciante e alvo;
  - no máximo 10 denúncias por dia por conta;
  - só pode denunciar quem tem relação com o alvo (solicitação, avaliação ou perfil público visível).
- O usuário acompanha o status das próprias denúncias.

### B3 — Bloqueio (API, migration 2)

- `UserBlock`:
  - campos: quem bloqueou, quem foi bloqueado, criado em, removido em;
  - desbloquear grava a remoção, sem apagar o registro.
- **Efeitos:**
  - a busca oculta o prestador bloqueado (em qualquer direção);
  - criar uma solicitação entre os dois é recusado;
  - listas e históricos existentes não mudam.

### B4 — Decisões e sanções (API, migration 3)

- `ModerationDecision`, só por inserção:
  - **resultado:** procedente ou improcedente;
  - **ações:** ocultar avaliação, ocultar "Sobre" do prestador, suspender conta (com prazo ou indefinidamente), reativar.
- **Conta suspensa:**
  - não entra;
  - tem as sessões revogadas;
  - some da busca;
  - recebe mensagem clara ao tentar entrar.
- **Avaliação ocultada:**
  - sai da vitrine;
  - deixa de contar na reputação;
  - o registro é mantido.
- Quem denunciou vê o resultado (procedente ou improcedente), sem os detalhes da sanção.
- **Proteção contra retaliação:** denúncia `REQUEST_USER` procedente tira da reputação de quem denunciou a avaliação que o denunciado fez naquele atendimento (já feita ou feita depois). Para não revelar a nota, a correção só entra na próxima divulgação de grupo da reputação, junto com outras notas.
- **Pedido de revisão da sanção:** quem foi suspenso vê o motivo e pode pedir revisão uma vez; a revisão é uma nova decisão registrada.

### B5 — Antifraude (somente sinais)

Sinais calculados apenas por leitura e mostrados ao admin:

- o mesmo celular em mais de uma conta;
- avaliações entre contas que compartilham celular;
- três ou mais solicitações concluídas entre o mesmo par em 7 dias;
- avaliação feita por conta criada há menos de 24 horas;
- concentração de notas máximas vindas de contas novas.

Cada sinal pode virar um caso. Nenhum gera sanção automática.

### B6 — Painel web (`apps/admin`, Vite + React)

- Login de administrador, com sessão curta e token só em memória.
- Fila de denúncias com filtros.
- Detalhe do caso com o conteúdo denunciado e o histórico.
- Decisão com motivo obrigatório.
- **Usuários:** busca por e-mail exato, status, suspender e reativar com motivo.
- **Prestadores e serviços:** ocultar e reativar.
- **Categorias:** ativar e desativar.
- Indicadores básicos (contagens).
- Auditoria somente leitura.

### B7 — App

- **Denunciar:** no perfil do prestador, em cada avaliação e no detalhe da solicitação.
- **Bloquear:** no perfil do prestador e no detalhe da solicitação.
- **No Perfil:** "Bloqueados", com opção de desbloquear, e "Minhas denúncias".
- **Regras da comunidade e contato de suporte:** o contato depende do domínio ou e-mail de suporte.
- **Filtro de termos ofensivos:** aplicado no "Sobre", no nome profissional e nos comentários de avaliação, recusando o envio com uma mensagem clara.

## Ordem de execução

B1 → B2 e B3 → B7 → B4 → B6 → B5. Cada bloco termina com testes, revisão e checkpoint de homologação.

## Banco de dados

- Três migrations novas.
- **Homologação:** aplicar exige autorização específica, uma a uma.
- **Principal:** nunca, sem autorização própria.
- O papel de admin é concedido por script SQL separado, também só com autorização.

## Pendências de definição (não bloqueiam B1)

1. E-mail ou canal de suporte publicado (depende do domínio).
2. Prazo de atendimento das denúncias (proposta: até 72 horas).
3. Durações padrão de suspensão (proposta: 7 dias, 30 dias ou indefinida).
4. Lista inicial de termos do filtro de conteúdo.

## B1 — Entregue em código (2026-12-09), ainda não aplicado no banco

- **Schema:** `AdminGrant` e `AdminAuditLog`. O snapshot `prisma/history/phase29.prisma.snapshot` guarda o schema anterior, e a validação de identidade passa a usá-lo.
- **Migration `20261210000000_admin_foundation`:**
  - só aditiva, presa à porta 15433;
  - garante no máximo uma concessão ativa por usuário (índice único filtrado);
  - três gatilhos protegem o histórico:
    - concessão não pode ser apagada;
    - concessão só aceita uma revogação, sem reescrever o histórico;
    - auditoria só recebe novas entradas, sem UPDATE/DELETE.
  - Validador estático: `scripts/admin-migration-validation.ts`, chamado por `check:migrations` e testado com mutações.
- **API (`src/admin`):**
  - `AdminGuard` roda depois do `AccessGuard` e confere a concessão ativa a cada requisição;
  - `AdminRateGuard`: 60 leituras e 20 escritas por minuto por conta;
  - **rotas:**
    - `POST /admin/session` — abre o painel e registra `ADMIN_ACCESS`;
    - `GET /admin/me`;
    - `GET /admin/audit` — paginado, somente leitura;
  - não existe rota de edição ou exclusão da auditoria;
  - o status de admin não aparece em `/auth/me`;
  - falhas de banco viram 503 sem detalhes.
- **Scripts preparados (NÃO executados):**
  - `docs/sql/admin-runtime-permissions.sql`: `omini_app` lê concessões e só insere na auditoria (DENY em escrita de concessões e em edição da auditoria);
  - `docs/sql/admin-grant.sql`: concede ou revoga o admin de uma conta ativa por e-mail, com motivo obrigatório. Os valores são preenchidos na hora e nunca commitados.
- **Ordem para homologar, cada passo com autorização:**
  1. Conferir as migrations pendentes.
  2. Aplicar a migration pelo runner de migrations (usuário de migração, porta 15433).
  3. Aplicar as permissões.
  4. Conceder o admin à conta escolhida.
  5. Recompilar e reiniciar a API pelo inicializador controlado.
  6. Testar `/admin/*` (sem painel web ainda; o painel é o B6).

## B2 + B3 — Entregue em código (2026-12-09), ainda não aplicado no banco

- **Schema:** `Report`, `ReportEvent` e `UserBlock`. O snapshot `prisma/history/phase30-admin.prisma.snapshot` guarda o schema logo após o B1; o contrato do B1 passa a usá-lo.
- **Migration `20261211000000_reports_blocks`:**
  - só aditiva, presa à porta 15433, exige a migration do B1 aplicada antes;
  - **denúncia:**
    - CHECKs de tipo de alvo, motivo, status coerente com `resolvedAt` e proibição de autodenúncia;
    - contestação (`REQUEST_REVIEW`) sempre com o motivo `REVIEW_DISPUTE`, e esse motivo só vale para contestação (valores mantidos no banco, mas sem uso desde 2026-12-10);
    - no máximo uma denúncia em aberto por pessoa e alvo (índice único filtrado em OPEN/IN_REVIEW);
    - nunca é apagada (gatilho); o histórico `ReportEvent` só recebe inserções;
  - **bloqueio:**
    - no máximo um bloqueio ativo por par (índice único filtrado), sem autobloqueio;
    - desbloquear só preenche `removedAt` uma vez; não pode ser apagado nem reescrito (gatilhos).
  - Validador estático: `scripts/moderation-migration-validation.ts`, chamado por `check:migrations` e testado com mutações.
- **API — denúncias (`src/moderation`):**
  - `POST /reports`:
    - `PROVIDER`: id do perfil do prestador; motivos: conteúdo ofensivo, golpe, perfil falso, outro;
    - `REQUEST_USER`: id da solicitação, só participantes; o denunciado é a outra parte; "Serviço não prestado" só para o cliente;
    - "Outro" exige explicação com 20 ou mais caracteres; limite de 10 denúncias em 24h;
    - `REQUEST_REVIEW` foi retirado em 2026-12-10 e agora é recusado com 400;
    - alvo inexistente e alvo de outra pessoa recebem a mesma resposta 404;
  - `GET /reports/mine`: só tipo, nome do alvo, motivo, status e datas; nunca a sanção nem quem mais denunciou.
- **API — bloqueio:**
  - `POST /blocks` com `providerId` (busca) ou `requestId` (a outra parte); idempotente; até 200 bloqueios ativos;
  - `GET /blocks` e `DELETE /blocks/:id` (o desbloqueio mantém o histórico);
  - **efeitos, nas duas direções:**
    - a busca e o detalhe do prestador escondem o par (o detalhe devolve 404);
    - nova solicitação é recusada com 403 `PROVIDER_UNAVAILABLE`, com a mesma mensagem para quem bloqueou e para quem foi bloqueado;
    - solicitações já abertas seguem o fluxo normal.
  - A busca continua pública; `OptionalAccessGuard` identifica quem está logado. Token ausente ou expirado = visitante; outras falhas não são engolidas, para o filtro nunca falhar aberto.
  - `ModerationRateGuard` limita leituras e escritas por conta e por IP.
- **Script preparado (NÃO executado):** `docs/sql/reports-blocks-runtime-permissions.sql`:
  - `omini_app` lê e insere denúncias, eventos e bloqueios;
  - a única coluna que pode alterar é `UserBlock.removedAt`;
  - DENY em exclusões, em edição de eventos e nas colunas de identidade da denúncia e do bloqueio;
  - a mudança de status das denúncias chega com as permissões do B4.
- **Ordem de implantação:** a API com este código só pode ser reiniciada na homologação **depois** das migrations do B1 e do B2/B3 e das permissões. A busca e a criação de solicitações consultam `UserBlock`; sem a tabela, elas falham (não liberam contato).

## B7 — Entregue em código (2026-12-09), depende do B1 e do B2/B3 aplicados

- **Perfil do prestador (busca):** o cartão "Algo errado com este perfil?" aparece só para quem está logado, com "Denunciar perfil" e "Bloquear profissional". Depois de bloquear, o app sai do perfil.
- **Detalhe da solicitação (os dois lados):** o cartão "Algum problema neste atendimento?" traz:
  - "Denunciar participante" ("Serviço combinado não foi prestado" só aparece para o cliente);
  - "Bloquear profissional" ou "Bloquear cliente". A solicitação aberta continua na tela e segue o fluxo normal.
- **Denúncia:** o motivo é escolhido numa lista; "Outro" pede uma explicação de 20 caracteres ou mais. A confirmação diz que a pessoa denunciada não sabe quem denunciou.
- **Sem contestação de avaliação (2026-12-10):** o botão foi retirado. A denúncia de participante avisa que, se for confirmada, uma avaliação que essa pessoa tenha feito sobre quem denunciou naquele atendimento deixa de contar na reputação.
- **Bloqueio:** a confirmação explica os efeitos (some da busca, nenhum dos dois abre nova solicitação, as abertas continuam, a outra pessoa não é avisada) e onde desfazer.
- **Minha conta → Segurança:** "Contas bloqueadas" (com Desbloquear) e "Minhas denúncias" (status: Recebida, Em análise, Procedente, Improcedente; sem informar sanções).
- **Busca logada:** o catálogo envia a sessão para a API esconder contas bloqueadas. Se a sessão estiver expirada, a busca volta a ser anônima, como a API faz.
- **Código de recusa:** a criação de solicitação recusada por bloqueio usa `PROVIDER_UNAVAILABLE` ("Não é possível enviar uma solicitação para este profissional."), separado do `CONTACT_UNAVAILABLE` do contato.
- **Teste no aparelho:** só funciona com a API nova, que por sua vez exige as migrations do B1 e do B2/B3 e as permissões aplicadas na homologação.

## Homologação (2026-12-10, OMINI_TEST 127.0.0.1:15433, com autorização a cada passo)

- Migrations `20261210000000_admin_foundation` e `20261211000000_reports_blocks` aplicadas pelo executor controlado; conferidos 5 tabelas, 7 gatilhos ativos e 3 índices únicos filtrados.
- Permissões `admin-runtime-permissions.sql` e `reports-blocks-runtime-permissions.sql` aplicadas com `sqlcmd -E` (identidade Windows administradora da instância); conferidas 33 entradas GRANT/DENY do `omini_app`, iguais aos scripts.
- API recompilada e religada pelo launcher controlado; rotas de denúncia, bloqueio e admin mapeadas; `/api/blocks` sem sessão responde 401.
- API religada de novo após retirar a contestação de avaliação (recusa `REQUEST_REVIEW`).
- **Teste no aparelho aprovado pelo responsável:** denunciar perfil (e aviso de denúncia repetida), bloquear prestador (some da busca, nova solicitação recusada), denunciar participante com o aviso sobre a avaliação, sem botão de contestação, e Minha conta → Segurança (bloqueados com desbloqueio, minhas denúncias).
- Pendente: concessão de admin (quando houver o painel, B6).
