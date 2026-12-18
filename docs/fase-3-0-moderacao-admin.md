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
3. ~~Durações padrão de suspensão~~ — decidido em 2026-12-10: 7 dias, 30 dias ou indefinida.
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

## B4 — Entregue em código (2026-12-10), aplicado e homologado (2026-12-11)

**Decisões do responsável (2026-12-10):**

- suspensão de 7 dias, 30 dias ou indefinida;
- solicitações abertas de uma conta suspensa continuam; a outra parte pode cancelar;
- advertência existe e aparece como aviso no app.

**Banco (migration `20261212000000_sanctions`):**

- `AccountSanction` (advertência ou suspensão, motivo, nota interna de 20+ caracteres, denúncia de origem opcional, fim opcional, ciência, levantamento). Uma só suspensão em vigor por conta (índice único filtrado). Nunca é apagada; os campos de origem não mudam e ciência/levantamento só são gravados uma vez (gatilhos).
- `SanctionAppeal`: um pedido de revisão por sanção, decidido uma vez.
- `ReviewExclusion`: avaliação de um atendimento (por direção) que deixou de contar; só inserção.
- `ProfileContentRemoval`: texto "Sobre" removido, com o valor anterior guardado; só inserção.
- Permissões em `docs/sql/sanctions-runtime-permissions.sql`: o `omini_app` só altera as colunas de status/decisão e nunca apaga.

**API:**

- Rotas admin (`/api/admin/...`, exigem concessão de admin): fila de denúncias, caso completo (registra visualização), assumir, decidir; busca de conta por id ou e-mail; sanção direta; levantar sanção; fila e decisão de pedidos de revisão. Ninguém modera a si mesmo; cada ação grava auditoria na mesma transação.
- **Decisão procedente** pode, de uma vez: aplicar advertência ou suspensão, remover o "Sobre" do prestador e, se a denúncia for de participante, tirar da reputação de quem denunciou a avaliação que o denunciado fez naquele atendimento. Se algo não puder ser feito (já suspensa, "Sobre" vazio), nada é gravado.
- **Suspensão:** conta inativa (some da busca e de tudo que já filtra contas ativas), sessões revogadas na hora. Ao fim do prazo, é levantada no próximo login.
- **Login de conta suspensa:** só com a senha certa responde 403 `ACCOUNT_SUSPENDED` com motivo, início, fim (ou indefinida), situação do pedido de revisão e um token de 15 minutos só para pedir revisão. Senha errada continua 401 genérico.
- **Pedido de revisão:** `POST /api/auth/suspension/appeal`, uma vez por sanção, mensagem de 20 a 1000 caracteres. Revisão aceita levanta a suspensão.
- **Advertência:** `GET /api/notices` lista as não vistas; `POST /api/notices/:id/ack` registra a ciência.
- Quem denunciou só vê Procedente/Improcedente. A nota interna nunca vai para o usuário.
- **Avaliação excluída e o grupo de divulgação:** a exclusão vale na hora. Se a nota já tinha sido divulgada dentro de um grupo, a proteção existente retira o grupo inteiro da média em vez de recalcular só sem ela, para não revelar a nota (troca aceita: a média pode cair de amostra até a próxima divulgação).

**App:**

- Login de conta suspensa abre a tela "Conta suspensa": motivo, até quando (ou "sem data para terminar"), o aviso sobre as solicitações abertas e o formulário "Pedir revisão" (ou a situação do pedido já feito).
- Advertência não vista aparece em tela cheia ao abrir o app (e ao voltar para ele), com o motivo e o botão "Entendi".

**Testes:** API 376 (inclui `sanctions-http`, `sanctions-sql` e `prisma-transaction-guard`), app 324, typecheck e lint ok, `check:migrations` ok.

**Estabilidade (2026-12-10):** a API de homologação caiu sozinha com `EREQINPROG` ("Can't rollback transaction. There is a request in progress"). Causa reproduzida sem banco: quando uma transação interativa passa do tempo limite, o Prisma 6.19 a desfaz por um timer sem `await`; o `@prisma/adapter-mssql` chama o driver enquanto uma consulta dela ainda roda; o `mssql` recusa e a rejeição não tratada encerra o processo. Correção em `src/persistence/prisma.factory.ts`, sem mexer em dependências: o adaptador é envolvido para que desfazer/confirmar espere a consulta em andamento (no máximo o `requestTimeout` de 5 s), e toda transação passa a ter `maxWait` 5 s e `timeout` 15 s, acima do limite de uma consulta. Teste `prisma-transaction-guard` (adaptador e driver reais, sem conexão).

**Situação:** aplicado e homologado em 2026-12-11 (ver Homologação). As rotas admin só serão usadas de fato com o painel (B6); a decisão de denúncia (procedente/improcedente, remoção do "Sobre", exclusão de avaliação) foi coberta pelos testes, não pelo aparelho.

## B6 — Aplicado e homologado (2026-12-12)

**Decisões do responsável (2026-12-11):** usar Vite (`vite` 8.4.2 e `@vitejs/plugin-react` 6.3.1, versões exatas, só como dependências de desenvolvimento do `apps/admin`) e entregar o escopo completo do desenho.

**Painel (`apps/admin`, Vite + React):**

- Roda só nesta máquina (`http://127.0.0.1:5173`, `npm run dev -w @omini/admin`). O servidor de desenvolvimento repassa `/api` para a API de homologação na mesma máquina, então não foi preciso mudar `CORS_ORIGINS`.
- Login só para contas com concessão de admin; a sessão fica na memória da aba (recarregar ou fechar encerra) e é renovada uma vez quando o acesso expira. Conta suspensa não vê detalhes da suspensão no painel.
- Cada tela tem endereço próprio (`#/denuncias/<id>`, `#/contas/<id>`…), então os botões do navegador e o "← Voltar" funcionam. O endereço só leva ids, nunca e-mail ou nome.
- Abas: Indicadores, Denúncias (fila com filtro, caso completo, assumir, decidir com confirmação), Revisões, Contas (busca por e-mail exato, ficha, advertir/suspender, encerrar), Prestadores, Categorias e Auditoria (somente leitura).
- Os tipos de `react-dom/client` foram declarados no próprio painel, para não instalar `@types/react-dom`.

**Ocultar prestador ou serviço (migration `20261213000000_catalog_hides`):**

- Nova tabela `CatalogHide`: prestador inteiro (`serviceId` nulo) ou um serviço, com motivo de 20+ caracteres, quem ocultou e quando; encerrar grava quem, quando e por quê. Nunca é apagada, encerra uma vez só e há no máximo uma ocultação ativa por alvo (gatilhos e índices únicos filtrados). Um gatilho confere que o serviço pertence ao prestador.
- Tabela própria em vez de `isActive`: o prestador liga e desliga os próprios serviços, então a ocultação da moderação não pode usar o mesmo campo.
- Efeito: some da busca, do perfil público e de novas solicitações. Solicitações em andamento continuam. O prestador continua acessando a própria área (ainda sem aviso de que algo está oculto — ver "Falta").
- Permissões em `docs/sql/catalog-hides-runtime-permissions.sql`: o `omini_app` só insere, lê e grava o encerramento; DELETE e alteração da origem negados.

**Categorias:** ativar e desativar com motivo, usando o `ServiceCategory.isActive` que já existe (o `omini_app` já pode alterá-lo desde a Fase 2.1). A mudança vai para a auditoria.

**Indicadores:** `GET /api/admin/metrics`, só contagens (denúncias abertas e em análise, revisões em aberto, contas suspensas, ocultações, categorias desativadas, contas, prestadores, solicitações dos últimos 7 dias).

**Rotas novas:** `GET /api/admin/providers`, `GET /api/admin/providers/:id` (registra consulta), `POST /api/admin/providers/:id/hide`, `POST /api/admin/services/:id/hide`, `POST /api/admin/catalog-hides/:id/lift`, `GET /api/admin/categories`, `POST /api/admin/categories/:id/status`, `GET /api/admin/metrics`.

**Testes:** API 383 (inclui `catalog-moderation-http` e `catalog-hides-sql`), app 324, painel 23; typecheck, lint, build do painel e `check:migrations` ok.

**Homologação (OMINI_TEST 127.0.0.1:15433, com autorização a cada passo):**

- 2026-12-11: migration `20261213000000_catalog_hides` aplicada pelo executor controlado; conferência somente leitura ok (9 colunas, 3 gatilhos ativos, 2 índices únicos filtrados, 2 CHECK confiáveis, 4 FKs sem cascata, migration concluída sem rollback).
- 2026-12-11/12: permissões aplicadas e conferidas (leitura e inclusão; alteração só nas colunas de encerramento; DELETE e alteração da origem negados; `omini_app` sem papéis amplos).
- 2026-12-12: API religada; no painel e no aparelho, prestador ocultado sumiu da busca e voltou ao ser devolvido; o mesmo com um serviço; categoria desativada sumiu dos filtros e voltou ao ser reativada. A auditoria registrou cada ação com o motivo e os indicadores acompanharam.
- Observação: no modo de desenvolvimento do painel a consulta da ficha é registrada duas vezes (o React monta a tela duas vezes); o build final não faz isso.

**Aviso ao prestador (em código, 2026-12-13, sem migration):** decisão do responsável: mostrar só o aviso com a data; o motivo continua interno da equipe.

- `GET /api/provider/me` passa a trazer `hiddenByModerationAt` no perfil e em cada serviço: só a data da ocultação ativa, nunca o motivo nem quem ocultou. Campo opcional, então apps antigos não são afetados.
- App: no painel inicial, um cartão "Oculto pela equipe Omini" substitui "Seu cadastro está visível para clientes". Ele aparece quando o perfil está oculto ou quando todos os serviços ativos estão ocultos. A tela Meu perfil mostra o mesmo cartão, e em Meus serviços cada serviço oculto ganha o selo "Oculto pela equipe" com a data. O texto diz que as solicitações em andamento continuam.
- Testes: mapeamento do Prisma (só `createdAt` da ocultação ativa, sem motivo), HTTP (aparece ao ocultar e some ao devolver, sem o motivo na resposta) e tela do app.

- 2026-12-14: API religada com o aviso e testada no aparelho pelo responsável. Pelo painel, o perfil e um serviço do "Prestador Teste Omini" foram ocultados e depois devolvidos. A auditoria registrou `PROVIDER_HIDDEN`, `SERVICE_HIDDEN` e duas vezes `CATALOG_HIDE_LIFTED`, todos com motivo, e os indicadores voltaram a 0 prestadores e 0 serviços ocultos.

## B5 — Aplicado e homologado (2026-12-13), sem migration

**Decisões do responsável (2026-12-12):** sem caso novo de antifraude. Cada sinal leva à ficha da conta (aba Contas), onde já dá para advertir ou suspender com motivo. Os limites propostos foram aprovados.

- `GET /api/admin/signals`: só para admin, calculado apenas com leitura do banco. A consulta fica registrada na auditoria (`FRAUD_SIGNALS_VIEWED`). Nenhum sinal grava denúncia, sanção ou qualquer outra coisa.
- **Sinais** (limites em `FRAUD_SIGNAL_RULES`, no pacote compartilhado):
  - mesmo celular em 2 ou mais contas, comparando o número normalizado; só os 4 últimos dígitos aparecem;
  - avaliações entre contas com o mesmo celular, em qualquer data e sem mostrar a nota;
  - 3 ou mais solicitações concluídas entre o mesmo cliente e prestador dentro de 7 dias;
  - avaliação feita por conta com menos de 24 horas;
  - prestador ou cliente com 3 ou mais notas máximas, metade ou mais vindas de contas com menos de 7 dias.
- Exceto o celular repetido, os sinais olham os últimos 30 dias. Cada lista mostra até 50 itens.
- As avaliações vêm de `ParticipantReview`, que já inclui as avaliações antigas copiadas.
- Painel: aba **Sinais**, com cada nome levando à ficha da conta.
- Testes: API 387, app 324, painel 24; typecheck, lint, build do painel e verificações ok.

**Homologação (OMINI_TEST, com autorização):**

- 2026-12-12: API religada pelo launcher controlado com a rota `/api/admin/signals`. Nos dados de homologação apareceram 2 grupos de celular repetido, 6 avaliações entre contas com o mesmo celular, 1 par frequente, 6 avaliações de conta nova e 0 concentrações de nota máxima. Isso é esperado, porque as contas de teste foram criadas por nós e se avaliaram logo depois.
- 2026-12-13: o responsável testou no painel e aprovou: as 5 seções mostraram essas quantidades, o celular apareceu só com o final, nenhuma nota apareceu, os nomes abriram a ficha da conta e a auditoria registrou "Sinais antifraude consultados".

## Homologação (2026-12-10, OMINI_TEST 127.0.0.1:15433, com autorização a cada passo)

- Migrations `20261210000000_admin_foundation` e `20261211000000_reports_blocks` aplicadas pelo executor controlado; conferidos 5 tabelas, 7 gatilhos ativos e 3 índices únicos filtrados.
- Permissões `admin-runtime-permissions.sql` e `reports-blocks-runtime-permissions.sql` aplicadas com `sqlcmd -E` (identidade Windows administradora da instância); conferidas 33 entradas GRANT/DENY do `omini_app`, iguais aos scripts.
- API recompilada e religada pelo launcher controlado; rotas de denúncia, bloqueio e admin mapeadas; `/api/blocks` sem sessão responde 401.
- API religada de novo após retirar a contestação de avaliação (recusa `REQUEST_REVIEW`).
- **Teste no aparelho aprovado pelo responsável:** denunciar perfil (e aviso de denúncia repetida), bloquear prestador (some da busca, nova solicitação recusada), denunciar participante com o aviso sobre a avaliação, sem botão de contestação, e Minha conta → Segurança (bloqueados com desbloqueio, minhas denúncias).
- Pendente: concessão de admin (quando houver o painel, B6).
- Migration `20261212000000_sanctions` aplicada pelo executor controlado; conferidos (consulta somente leitura) 4 tabelas, 6 gatilhos ativos, o índice único filtrado da suspensão em vigor e 13 restrições CHECK; registro da migration concluído, sem rollback.
- Permissões `sanctions-runtime-permissions.sql` aplicadas com `sqlcmd -E` (pelo PowerShell); conferidas (consulta somente leitura) as entradas do `omini_app` em Report, AccountSanction, SanctionAppeal, ReviewExclusion e ProfileContentRemoval: só INSERT/SELECT e UPDATE nas colunas de status/decisão, DELETE negado em todas, UPDATE negado nas colunas de origem e nas tabelas só de inclusão.
- API religada com o B4 e a correção `EREQINPROG` (65 rotas; `/api/notices` e `/api/admin/reports` sem sessão respondem 401).
- **2026-12-11:** conta de administrador de teste criada pelo cadastro da API e promovida com `admin-grant.sql` (1 administrador ativo); rotas admin passaram a responder 200 para ela.
- **Teste no aparelho aprovado pelo responsável (2026-12-11), sanções aplicadas por chamada direta à API admin:** advertência (aviso "Advertência da equipe Omini" ao voltar para o app, "Entendi" registrou a ciência e o aviso não voltou); suspensão de 7 dias (sessão encerrada, login com a senha certa abriu "Conta suspensa" com término e motivo, pedido de revisão enviado pelo app); pedido aceito pela API levantou a suspensão e a conta voltou a entrar normalmente.
- Observação: o limite de 5 logins por e-mail a cada 15 minutos também vale para a conta de administrador; a ferramenta de teste passou a reaproveitar a sessão (refresh) em vez de entrar a cada chamada.
