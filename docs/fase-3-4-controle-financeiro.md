# Fase 3.4 — Controle financeiro do prestador

Estado: **B1 concluído no ambiente de testes; B2, B3 e o atalho do B4 implementados e testados; rodada 2 (vários gastos, contas a pagar e parcelas, lucro por serviço) implementada e testada, migration preparada e não aplicada; falta a homologação** (2026-12-18). Branch `feature/fase-3-4-controle-financeiro`, criada da `main` em `901fa28`.

## Situação inicial

- O Omini não intermedeia preço nem pagamento: cliente e prestador combinam diretamente (modelo de assinatura de prestadores, ver `fase-2-5-contato-avaliacoes.md`). Por isso **nenhuma tabela guarda valor de serviço** hoje. O único ponto ligado a dinheiro é o motivo de cancelamento `PRICE_DISAGREEMENT`.
- As solicitações (`ServiceRequest`) já têm o que um atalho de registro precisa: cliente (`clientNameSnapshot`), serviço (`serviceTitleSnapshot`), status e `completedAt`.
- A exclusão de conta (`272776b`) anonimiza o usuário e preserva o histórico compartilhado. Dados financeiros são só do prestador, então precisam ser **apagados** na exclusão, e não anonimizados.
- O plano diretor define a fase como módulo **isolado e privado, sem integração bancária e sem dependências externas**.

## Decisões do responsável (2026-12-17)

1. **Origem dos ganhos:** lançamento manual livre e, também, um atalho "Registrar valor" nas solicitações concluídas, que já preenche cliente, serviço e data. O valor é privado: o cliente nunca vê.
2. **Despesas:** sim, com categorias fixas.
3. **A receber:** cada ganho é "Recebido" ou "A receber" com data prevista. O resumo mostra o total pendente e destaca os atrasados.
4. **Relatórios:** resumo mensal no app, sem dependência nova. Exportação fica para depois.

## Requisitos

### Lançamentos

| Campo | Entrada (ganho) | Saída (despesa) |
|---|---|---|
| Valor | obrigatório, R$ 0,01 a R$ 999.999,99 | igual |
| Data | data do serviço ou do recebimento | data do gasto |
| Descrição | até 120 caracteres | até 120 caracteres |
| Categoria | Serviço, Outros | Material, Transporte/combustível, Ferramentas e equipamentos, Alimentação, Impostos e taxas, Outros |
| Cliente | nome livre, opcional (até 80) | — |
| Forma de pagamento | opcional: Pix, dinheiro, cartão, transferência, outro | igual |
| Situação | Recebido, ou A receber com data prevista | sempre paga |
| Solicitação | vínculo opcional com uma solicitação **concluída** do próprio prestador | — |

- Valores guardados em **centavos inteiros**, nunca em ponto flutuante. Moeda única: real.
- Datas são **datas de calendário** (sem hora), interpretadas no fuso de Brasília.
- Cada solicitação concluída pode ter **no máximo um** ganho vinculado. O atalho leva à edição se o ganho já existe.
- O prestador pode editar e apagar os próprios lançamentos a qualquer momento (apagar pede confirmação e é definitivo).
- "Marcar como recebido" é uma ação de um toque, que grava a data de recebimento (hoje, editável).

### Resumo mensal

- Mês atual por padrão, com navegação entre meses.
- **Recebido no mês:** ganhos recebidos com data de recebimento no mês.
- **Despesas do mês** e **Saldo** (recebido − despesas).
- **A receber:** total pendente em aberto (todos os meses), com os **atrasados** (data prevista já passou) em destaque.
- Totais por categoria de despesa e comparação com o mês anterior.
- **Total do ano** (janeiro até o mês exibido): recebido, despesas e saldo.

### Privacidade e acesso

- Só o próprio prestador lê e altera os seus lançamentos. Toda rota valida o dono no servidor; o painel administrativo **não** tem acesso.
- Disponível para quem tem perfil prestador ativo. Se o perfil for desativado, os dados ficam guardados e voltam quando ele for reativado.
- Logs e auditoria nunca registram valores, descrições nem nomes de cliente.
- **Exclusão de conta apaga definitivamente** todos os lançamentos, na mesma transação da exclusão.

### Fora do escopo desta fase

Exportação (CSV/planilha), integração bancária ou Pix, emissão de nota fiscal, cálculo de impostos e do limite do MEI, metas, lembretes de cobrança por push e despesas "a pagar".

Requisitos aprovados pelo responsável em 2026-12-17.

## Arquitetura (aprovada em 2026-12-17)

### Revisão da primeira proposta

A primeira versão tratava o lançamento como um cadastro comum. Em sistema financeiro, isso tem seis falhas, corrigidas abaixo:

| # | Falha | Risco | Correção |
|---|---|---|---|
| 1 | Edição e exclusão sem rastro | O prestador não consegue saber por que o saldo mudou; erro sem volta | **Histórico imutável** de cada movimentação (`FinanceEntryRevision`) |
| 2 | Exclusão definitiva imediata | Um toque errado apaga um recebimento | **Exclusão reversível** por 30 dias (lixeira), depois expurgo |
| 3 | Idempotência só na criação | Rede instável repete "marcar recebido" ou "excluir" | **Toda** alteração exige `Idempotency-Key`, gravada no histórico |
| 4 | `SUM` sobre coluna `INT` | O SQL Server estoura acima de R$ 21,4 milhões somados | Somas sempre em `BIGINT` |
| 5 | `DELETE` liberado sem trava no banco | Um bug de código apaga dados financeiros | Gatilho só permite apagar fisicamente em conta excluída ou lixeira vencida |
| 6 | Formatação e datas no aparelho | `Intl` do Hermes varia; fuso do aparelho muda o "atrasado" | Formatação própria e determinística; datas sempre `AAAA-MM-DD`; "hoje" vem do servidor (Brasília) |

### Princípios do domínio

- **Dinheiro é inteiro.** Valores em centavos (`INT` por lançamento, `BIGINT` em somas); nenhum cálculo com ponto flutuante. A única divisão (variação percentual entre meses) é só exibição, arredondada na tela.
- **Regime de caixa.** "Recebido no mês" usa a data em que o dinheiro entrou, como o relatório mensal do MEI. A data do serviço continua guardada para consulta.
- **Datas de calendário.** `DATE` no banco, `AAAA-MM-DD` no contrato, sem hora nem fuso. "Hoje" e "atrasado" são calculados no servidor em `America/Sao_Paulo`.
- **Nada some sem rastro.** Toda movimentação gera uma revisão imutável; a exclusão é lógica e reversível por 30 dias.
- **Dado privado do titular.** Só o próprio prestador acessa. Exclusão de conta apaga tudo, inclusive o histórico (LGPD).

### Dados — migration aditiva `20261217000000_finance_ledger`

Duas tabelas novas. Nenhuma tabela existente muda; o Prisma só ganha relações inversas em `User` e `ServiceRequest`. Os lançamentos pertencem ao **usuário** (não ao perfil de prestador): sobrevivem à desativação do perfil e são apagados de uma vez na exclusão de conta.

**`FinanceEntry`** — o estado atual de cada lançamento.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | `UNIQUEIDENTIFIER` | `newid()` |
| `userId` | `UNIQUEIDENTIFIER` | FK `User`; dono; imutável |
| `kind` | `NVARCHAR(16)` | `INCOME` ou `EXPENSE`; imutável |
| `amountCents` | `INT` | 1 a 99.999.999 |
| `occurredOn` | `DATE` | data do serviço ou do gasto; de 2000-01-01 até hoje |
| `description` | `NVARCHAR(120)` | 1 a 120 caracteres, sem quebras de linha |
| `category` | `NVARCHAR(32)` | lista fechada, compatível com o tipo |
| `paymentMethod` | `NVARCHAR(16) NULL` | `PIX`, `CASH`, `CARD`, `TRANSFER`, `OTHER` |
| `clientName` | `NVARCHAR(80) NULL` | só em entrada |
| `status` | `NVARCHAR(16)` | entrada: `RECEIVED` ou `PENDING`; saída: sempre `PAID` |
| `dueOn` | `DATE NULL` | obrigatória em `PENDING` |
| `receivedOn` | `DATE NULL` | obrigatória em `RECEIVED`, até hoje; nula nos demais |
| `requestId` | `UNIQUEIDENTIFIER NULL` | FK `ServiceRequest`; só em entrada; imutável |
| `deletedAt` | `DATETIME2 NULL` | exclusão lógica |
| `version` | `INT` | concorrência otimista |
| `createdAt` / `updatedAt` | `DATETIME2` | `sysutcdatetime()` |

**`FinanceEntryRevision`** — histórico imutável (uma linha por movimentação), que também é o **registro de idempotência**.

| Coluna | Regra |
|---|---|
| `id`, `entryId` (FK), `userId` | dono repetido para filtrar e isolar sem `JOIN` |
| `action` | `CREATE`, `UPDATE`, `RECEIVE`, `DELETE`, `RESTORE` |
| `version` | versão do lançamento **depois** da ação |
| cópia dos campos financeiros | valor, datas, categoria, situação, descrição, cliente, forma de pagamento |
| `idempotencyKey`, `payloadHash` | único por `(userId, idempotencyKey)`; repetição com o mesmo conteúdo devolve o resultado original, com conteúdo diferente responde 409 |
| `createdAt` | `sysutcdatetime()` |

Regras garantidas pelo próprio banco:

- `CHECK`s: categoria × tipo; situação × datas; campos exclusivos de entrada; limites de valor e de texto.
- Índice único filtrado: no máximo um ganho **ativo** por solicitação (`requestId IS NOT NULL AND deletedAt IS NULL`). Dois toques simultâneos no atalho geram um lançamento e um 409.
- `FinanceEntry_RequestOwner`: a solicitação vinculada precisa ser do próprio prestador e estar `COMPLETED`.
- `FinanceEntry_Immutable`: `userId`, `kind`, `requestId` e `createdAt` não mudam; `version` só sobe de um em um.
- `FinanceRevision_AppendOnly`: revisões nunca são alteradas.
- `Finance_PurgeGuard` (nas duas tabelas): apagar fisicamente só é aceito se a conta do dono estiver excluída (`User.deletedAt`) ou se o lançamento estiver na lixeira há mais de 30 dias. Qualquer outro `DELETE` — inclusive por bug — é recusado pelo banco.
- Índices: `(userId, occurredOn)`, `(userId, receivedOn)`, filtrado `(userId, dueOn) WHERE status = 'PENDING' AND deletedAt IS NULL`, `(userId, deletedAt)` e `(entryId, version)` nas revisões.
- Travas de sempre: só `OminiDB`, só porta 15433, verificação de objetos existentes, transação única com `ROLLBACK`, sem `GO`.

**Permissões** (`docs/sql/finance-runtime-permissions.sql`, aplicado por você como admin): `SELECT`, `INSERT`, `UPDATE` e `DELETE` em `FinanceEntry`; `SELECT`, `INSERT` e `DELETE` em `FinanceEntryRevision`; `DENY UPDATE` nas colunas imutáveis e em toda a tabela de revisões. O `DELETE` concedido fica limitado pelo `Finance_PurgeGuard`.

Verificação: `scripts/finance-migration-validation.ts` no `check:migrations` (somente aditiva, `CHECK`s, gatilhos, índices) e `docs/sql/finance-runtime-check.sql`, somente leitura, para conferir permissões e gatilhos no ambiente de testes depois de aplicar.

### API — módulo `finance` (NestJS)

Módulo isolado, atrás da flag `FINANCE_ENABLED` (desligada por padrão; com ela desligada as rotas respondem 404 e a API não toca nas tabelas). Não importa nada do módulo de solicitações: consulta `ServiceRequest` só para leitura no próprio repositório.

**Segurança e isolamento**

- `AccessGuard` + verificação no banco, a cada requisição, de **perfil prestador ativo** (não confia em papel guardado no token). Conta sem perfil: 403 `PROVIDER_REQUIRED`.
- Todo `SELECT`, `UPDATE` e `DELETE` filtra por `userId` do token **no próprio `WHERE`**. Lançamento de outra pessoa responde 404, nunca 403.
- Validação estrita: campos desconhecidos são recusados, textos normalizados (espaços, Unicode NFC), sem caracteres de controle.
- Limite de requisições próprio (leitura e escrita separados).
- `Cache-Control: no-store` em todas as respostas.
- Logs nunca registram corpo, valores, descrições nem nomes de cliente.

**Concorrência e idempotência**

- Toda escrita leva `idempotencyKey` (UUID) no corpo, como no resto da API, e, exceto a criação, a `version` esperada.
- Cada escrita é uma transação curta: `UPDATE ... WHERE id = @id AND userId = @user AND version = @v` + `INSERT` da revisão. Zero linhas afetadas → 409 `VERSION_CONFLICT` com a versão atual.
- Violação de índice único (atalho repetido, chave reutilizada) é traduzida para 409 com código próprio, nunca 500.
- O expurgo da lixeira vencida roda em transação própria antes de cada escrita e ao abrir o resumo (sem tarefa agendada); assim ele vale mesmo quando a operação seguinte é recusada.

**Rotas**

| Rota | Uso |
|---|---|
| `GET /api/finance/summary?month=AAAA-MM` | resumo do mês: recebido, despesas, saldo, a receber, atrasados, por categoria, mês anterior, acumulado do ano e a data de "hoje" usada no cálculo |
| `GET /api/finance/entries?month=AAAA-MM&page=` | lançamentos do mês, 50 por página |
| `GET /api/finance/receivables` | ganhos `PENDING`, ordenados pela data prevista |
| `GET /api/finance/trash` | lançamentos excluídos nos últimos 30 dias |
| `GET /api/finance/entries/:id` | um lançamento com o seu histórico |
| `GET /api/finance/entries/by-request/:requestId` | ganho ativo vinculado à solicitação (ou 404) — usado pelo atalho |
| `POST /api/finance/entries` | cria |
| `PATCH /api/finance/entries/:id` | edita |
| `POST /api/finance/entries/:id/receive` | marca como recebido |
| `POST /api/finance/entries/:id/delete` | exclui (vai para a lixeira) |
| `POST /api/finance/entries/:id/restore` | restaura da lixeira |

- Somas no SQL Server com `SUM(CAST(amountCents AS BIGINT))`, convertidas para número no Node com verificação de faixa segura.
- **Exclusão de conta:** dentro da transação existente em `prisma-auth.repository.ts`, a conta é marcada como excluída **antes** e os lançamentos e revisões são apagados em seguida — o `Finance_PurgeGuard` só deixa apagar nessa ordem.

### Contratos compartilhados (`packages/shared/src/finance.ts`)

Tipos, códigos e rótulos (categorias, formas de pagamento, situações, ações do histórico), limites, conversão `"1.234,56" ↔ 123456` centavos, formatação `R$ 1.234,56` própria (sem depender do `Intl` do aparelho), validação de `AAAA-MM` e `AAAA-MM-DD`. A API e o app usam as mesmas funções e os mesmos testes.

### App — área "Finanças" do prestador

**Navegação:** quarto item na barra inferior do prestador, **Finanças** (ícone carteira), entre Solicitações e Minha conta.

**Telas**

- `app/provider/finance/index.tsx` — **Resumo**: seletor de mês; cartões **Recebido**, **Gastos** e **Saldo**; faixa **A receber** com atrasados em destaque; gastos por categoria em barras; comparação com o mês anterior; acumulado do ano; lista de lançamentos do mês; botões **+ Ganho** e **+ Gasto**.
- `app/provider/finance/edit.tsx` — formulário de criação e edição, com o histórico do lançamento ao final e **Excluir**.
- `app/provider/finance/receivables.tsx` — **A receber**, com **Marcar como recebido** em um toque.
- `app/provider/finance/trash.tsx` — **Excluídos recentemente**, com **Restaurar**.
- **Atalho:** na solicitação concluída, **Registrar valor** (ou **Ver valor registrado**), abrindo o formulário com cliente, serviço e data de conclusão preenchidos.

**UX para quem não é da área financeira**

- Linguagem do dia a dia ("Recebido", "Gastos", "Saldo", "A receber"), nunca "débito/crédito" ou "competência".
- Valor digitado no teclado numérico com máscara que preenche dos centavos para a esquerda (digitar `1500` mostra `R$ 15,00`), sem precisar de vírgula.
- Entradas e saídas diferenciadas por **sinal e ícone**, além da cor (acessível para daltonismo e leitor de tela).
- Data padrão "hoje", com atalhos "Ontem" e "Escolher data".
- Após excluir, aviso com **Desfazer**; a lixeira guarda por 30 dias.
- **Ocultar valores** (ícone de olho), como nos apps de banco, lembrado no aparelho — útil ao mostrar a tela a um cliente.
- Estados vazios que ensinam o próximo passo; erros de rede preservam o que foi digitado e reenviam com a **mesma** chave de idempotência (sem duplicar).
- Dados financeiros ficam só em memória: nada é gravado no aparelho e tudo é descartado ao sair da conta.

### LGPD

- Finalidade única: controle financeiro pessoal do próprio prestador. Nenhum uso em catálogo, reputação, antifraude ou painel administrativo.
- Minimização: nome do cliente opcional; o formulário orienta a não escrever dados pessoais na descrição.
- Eliminação: lixeira expurgada após 30 dias; exclusão de conta apaga tudo, inclusive o histórico.
- Pendente fora do código: incluir o controle financeiro no texto da política de privacidade antes da publicação.

### Testes previstos

- **Contratos (shared):** conversão e formatação de valores (zero, limites, milhar, entrada inválida), datas e meses.
- **API:** validação de cada campo e combinação; isolamento entre prestadores (404); conta sem perfil prestador (403); idempotência de **todas** as escritas (repetição igual e chave reutilizada com conteúdo diferente); conflito de versão (409); atalho com solicitação alheia, não concluída ou já registrada, inclusive duas criações simultâneas; somas do resumo (virada de mês e de ano, atrasados no fuso de Brasília, totais acima do limite de `INT`); lixeira, restauração e expurgo; exclusão de conta apagando lançamentos e histórico; flag desligada (404).
- **Migration:** validação estática e, no ambiente de testes, a verificação somente leitura de permissões e gatilhos.
- **App:** máscara de valor, formulário (criar, editar, excluir, desfazer, recebido / a receber), resumo e troca de mês, ocultar valores, lixeira, atalho na solicitação concluída, item novo na barra inferior.

### Fora do escopo (registrado para depois)

Recebimento parcial (por ora, divida em dois lançamentos), exportação, despesas "a pagar", anexos e comprovantes, custo de deslocamento por serviço, e a ação "apagar todos os meus dados financeiros" sem excluir a conta.

### Entrega em blocos (um checkpoint por bloco)

1. **B1 — Base:** contratos compartilhados, migration, script de permissões e verificação somente leitura (só preparados), schema Prisma e validação estática. Depois: aplicar migration e permissões no ambiente de testes, **cada uma com sua autorização**.
2. **B2 — API** completa com testes, incluindo a limpeza na exclusão de conta.
3. **B3 — App:** Finanças (resumo, formulário, a receber, lixeira) e item na barra inferior.
4. **B4 — Atalho** nas solicitações concluídas, ajustes e homologação completa no aparelho.

## Próximo checkpoint

Aprovação da arquitetura revisada. Depois, B1.

## Andamento

### B1 — Base (preparado em 2026-12-17)

- `packages/shared/src/finance.ts`: códigos, rótulos, limites, `parseBrl`, `centsFromDigits`, `formatBrl`, datas de calendário, `financeToday` (Brasília) e `financeEntryProblems` (todas as regras do lançamento, com mensagens).
- Migration `20261217000000_finance_ledger` (**preparada, não executada**), `docs/sql/finance-runtime-permissions.sql` e `docs/sql/finance-runtime-check.sql` (somente leitura).
- `schema.prisma` com `FinanceEntry` e `FinanceEntryRevision`; o schema anterior foi guardado em `prisma/history/phase31-account-deletion.prisma.snapshot`.
- Validação estática `scripts/finance-migration-validation.ts` ligada ao `check:migrations`; o validador genérico passou a reconhecer colunas `DATE`.
- Testes: `finance-shared.test.ts` (9) e `finance-sql.test.ts` (4, incluindo 27 adulterações da migration que precisam ser recusadas).

Falta no B1, cada passo com autorização própria: aplicar a migration no ambiente de testes (`db:migrate:deploy`, porta 15433), aplicar as permissões como administrador e rodar a verificação somente leitura como `omini_app`.

- 2026-12-17: migration `20261217000000_finance_ledger` aplicada no ambiente de testes (`127.0.0.1:15433/OminiDB`, `omini_migrator`) pelo runner controlado, com autorização; `db:migrate:status` limpo em seguida.
- 2026-12-17: permissões `finance-runtime-permissions.sql` aplicadas pelo responsável como administrador, sem erro.
- 2026-12-17: verificação somente leitura `finance-runtime-check.sql` executada como `omini_app`, com autorização: **aprovada** (27 permissões conforme a política, 6 gatilhos ativos, `CHECK`s e chaves estrangeiras confiáveis).

### B2 — API (implementado em 2026-12-17)

- Módulo `apps/api/src/finance`: `FinanceController` (11 rotas), `FinanceService`, `PrismaFinanceRepository`, `FinanceEnabledGuard` (404 com a flag desligada, antes da autenticação) e `FinanceRateGuard` (60 escritas e 240 leituras por minuto por conta).
- Flag `FINANCE_ENABLED` (padrão desligada; exige `AUTH_ENABLED` e `PERSISTENCE_ENABLED`).
- Perfil prestador ativo conferido no banco em toda transação; tudo filtrado por dono; erros sem detalhes internos.
- Exclusão de conta apaga lançamentos e histórico **depois** de marcar a conta como excluída (exigência dos gatilhos), e funciona mesmo onde a migration não foi aplicada.
- Testes novos: `finance.test.ts` (16, HTTP de ponta a ponta), `finance-prisma.test.ts` (6, SQL gerado: somas em `BIGINT`, escopo por dono, ordem do expurgo, versão no `WHERE`) e a exclusão de conta atualizada. API: 437 testes passando.
- Ainda não exercitado contra o SQL Server real: isso acontece na homologação, com a flag ligada no ambiente de testes.

### B3 — App (implementado em 2026-12-18)

- Telas em `app/provider/finance`: **Resumo** (`index`), **formulário** (`edit`, criação e edição com histórico e Excluir), **A receber** (`receivables`) e **Excluídos recentemente** (`trash`). Código em `apps/mobile/src/finance` (`api.ts`, `components.tsx`, `screens.tsx`, `state.ts`).
- Item **Finanças** na barra inferior do prestador, entre Solicitações e Minha conta; não aparece na demonstração, e as telas exigem conta real com perfil prestador.
- Toda resposta da API é validada antes de aparecer (centavos inteiros, datas reais, combinação tipo/situação/categoria); resposta que chega depois de trocar de conta é descartada.
- Formulário: valor no teclado numérico com máscara, data com atalhos (Hoje, Ontem, Outra data), "Já recebi" ou "Vou receber" com previsão (Hoje, Em 7 dias, Em 30 dias), "Recebi em outro dia", forma de pagamento e cliente opcionais. A mesma validação da API roda antes do envio; nada inválido sai do aparelho.
- Reenvio após falha de rede usa a **mesma** chave de idempotência; mudar o conteúdo gera chave nova. Conflito de versão oferece "Ver versão mais recente".
- Excluir pede confirmação e o resumo oferece **Desfazer**; a lixeira mostra a partir de quando o lançamento será apagado de vez.
- **Ocultar valores** mascara todos os valores (também para leitor de tela) e é lembrado no aparelho; é a única informação do módulo gravada no aparelho (um sim/não, nunca valores).
- Com a flag `FINANCE_ENABLED` desligada no servidor, o item aparece e a tela informa que o controle financeiro ainda não está disponível.
- Testes novos: `finance-navigation.test.tsx` (13) e `finance-api.test.ts` (4). App: 356 testes passando.
- Ainda não visto em aparelho: isso acontece no B4, junto com o atalho na solicitação concluída e a homologação.

### B4 — Atalho na solicitação concluída (implementado em 2026-12-18)

- Na solicitação concluída, o prestador vê o cartão **Controle financeiro**: **Registrar valor** quando ainda não há lançamento ligado, ou o valor e a situação com **Ver valor registrado**. Com o módulo desligado no servidor, o cartão não aparece.
- O formulário recebe só o identificador da solicitação; serviço, cliente e data de conclusão vêm da API (nada pessoal no endereço da rota). Solicitação não concluída ou de outra pessoa não abre o formulário.
- Se outro aparelho registrar o valor antes, o envio é recusado sem duplicar e o formulário leva ao lançamento existente.
- Depois de salvar, o app volta para onde o formulário foi aberto (resumo ou solicitação).
- Testes novos: 3 em `finance-navigation.test.tsx`. App: 359 testes passando; API 437; painel 24.
- **Falta:** homologação no aparelho, com a flag `FINANCE_ENABLED` ligada só no ambiente de testes (cada passo com autorização).


### Rodada 2 — Vários gastos, contas a pagar e lucro por serviço (implementada em 2026-12-18)

Pedido do responsável: lançar vários gastos de uma vez, registrar material comprado para pagar depois e comparar com apps parecidos. Proposta aprovada em 2026-12-18. Diretriz: tudo muito simples para quem tem pouca familiaridade com tecnologia, **mantendo o padrão visual** das telas (sem botões ou atalhos maiores que os atuais).

- **Vários gastos de uma vez:** "Adicionar outro gasto" no formulário (até 10). Cada linha tem valor, descrição e categoria; data, situação e forma de pagamento valem para todas. O total aparece na hora e o botão diz "Salvar N gastos". Tudo é salvo junto ou nada (`POST finance/entries/batch`, idempotente).
- **Gastos a pagar:** "Já paguei" ou "Vou pagar" com vencimento (Hoje, Em 7 dias, Em 30 dias, Outra data). "Paguei em outro dia" registra a data do pagamento. O gasto conta no mês em que foi **pago** (regime de caixa, campo `paidOn`).
- **Parcelado:** para "Vou pagar", escolhe-se "De uma vez" ou "Parcelado" (2x a 12x). Antes de salvar, a tela mostra a divisão em centavos exatos (a 1ª parcela leva a sobra). Cada parcela é uma conta a pagar no mesmo dia dos meses seguintes ("Parcela 2 de 3").
- **Contas:** a antiga tela "A receber" virou **Contas**, com as opções A receber e A pagar. Cada conta tem "Marcar como recebido" ou "Marcar como pago". O resumo ganhou a faixa **A pagar**, que destaca as atrasadas.
- **Lucro por serviço:** o cartão da solicitação concluída mostra Recebido, Gastos e **Sobrou**. Os botões são "Registrar valor recebido" ou "Ver valor recebido", e "Adicionar gastos deste serviço". Gastos podem ficar ligados à solicitação; o ganho continua único por solicitação.
- O rótulo "Transporte e combustível" passou a ser "Deslocamento e combustível" (só o texto; o código continua `TRANSPORT`).

Dados — migration aditiva `20261218000000_finance_payables` (**preparada, não executada**):

- Colunas anuláveis `paidOn`, `groupId`, `installment` e `installments` em `FinanceEntry`, e `paidOn` em `FinanceEntryRevision`. Índice `(userId, paidOn)`.
- Única alteração de dados: os gastos pagos existentes recebem `paidOn = occurredOn`. O gatilho de imutabilidade é desligado só durante essa atualização, dentro da transação, e todos os gatilhos são conferidos ligados antes do `COMMIT`.
- Regras recriadas:
  - Gasto pago exige `paidOn`; gasto a pagar exige vencimento e não tem `paidOn`.
  - Parcelas só em gastos, de 2 a 12.
  - A ação `PAY` entra no histórico.
  - O índice único da solicitação passa a valer só para ganhos.
  - O gatilho de imutabilidade também protege o grupo de parcelas.
- `docs/sql/finance-payables-permissions.sql`: libera `UPDATE (paidOn)` e nega `UPDATE` no grupo de parcelas para `omini_app`. `finance-runtime-check.sql` foi ampliado com essas expectativas.
- Validação estática `scripts/finance-payables-migration-validation.ts` no `check:migrations`, com 20 adulterações recusadas em teste. A migration anterior agora é conferida contra `prisma/history/phase34-finance-ledger.prisma.snapshot`.

API: rotas novas
- `POST entries/batch`
- `POST entries/installments`
- `POST entries/:id/pay`
- `GET payables`
- `GET requests/:requestId`

O resumo passou a trazer o total a pagar e as contas atrasadas. API: 445 testes passando.

Passos no ambiente de testes, cada um com autorização própria:
1. 2026-12-18: migration `20261218000000_finance_payables` aplicada pelo runner controlado; `db:migrate:status` sem pendências em seguida.
2. 2026-12-18: o responsável aplicou `finance-payables-permissions.sql` como administrador.
3. 2026-12-18: verificação somente leitura como `omini_app` **aprovada** (0 divergências de permissão, 6 gatilhos ativos, 0 restrições não confiáveis).
4. 2026-12-18: API de homologação reconstruída e reiniciada pelo launcher controlado; `/api/health` 200 e rotas novas de finanças exigindo login (401).
5. Pendente: homologar no aparelho.

Sugestões registradas para depois: recibo para o cliente pelo WhatsApp, lembrete de cobrança, acompanhamento do teto do MEI, gastos recorrentes e exportação para o contador.

#### Ajustes de uso pedidos pelo responsável (2026-12-18)

- "Lançamentos do mês" e "Para onde foram os gastos" ficam recolhidos; um toque abre a lista.
- O formulário de várias linhas de gasto foi **retirado**. Um gasto é só o **valor total** e o **motivo**; a descrição é opcional e, em branco, vira o nome do motivo.
- Pode marcar mais de um motivo. Com dois ou mais, aparece "Quanto foi de cada?" e as partes precisam somar o total. Cada parte é salva como um gasto, todas juntas (`entries/batch`). Parcelado não aparece quando o total é dividido.

### Rodada 3 — Serviços do app e de fora do app (preparada em 2026-12-18)

Pedido do responsável: poder ligar ganhos e gastos a um atendimento do app **ou a um serviço combinado fora do app**. Proposta aprovada em 2026-12-18 ("Aprovo, preparar").

App:
- Ganho ou Gasto aberto em Finanças pergunta **"É de qual serviço? (opcional)"**: Nenhum, Atendimento do app ou Serviço de fora do app.
  - **Atendimento do app:** lista as solicitações concluídas (6 primeiras e "Mostrar mais atendimentos"). Num ganho, preenche a descrição e o cliente que estavam em branco.
  - **Serviço de fora do app:** escolhe um já criado ou "Novo serviço" (só o nome, até 80 caracteres). Sem nenhum ainda, o nome é pedido direto. O serviço é criado uma vez; se o lançamento falhar depois, salvar de novo usa o mesmo serviço.
- Finanças ganhou o cartão **Serviços**: cada serviço mostra Recebido, Gastos e **Sobrou** (inclui valores ainda a receber ou pagar, com aviso).
  - Um atendimento do app abre a solicitação, com o cartão de controle financeiro que já existia.
  - Um serviço de fora abre a tela dele, com Ganhos e Gastos e os botões Ganho e Gasto já ligados a ele.
- Um serviço de fora aceita **vários ganhos** (entrada e restante). O atendimento do app continua com um ganho só. Lançamentos editados mantêm o serviço; ele não muda depois de criado.

Dados — migration aditiva `20261219000000_finance_jobs` (aplicada no banco de testes em 2026-12-18):
- Tabela `FinanceJob`: `id`, `userId`, `name` NVARCHAR(80), `idempotencyKey`, `payloadHash`, `createdAt`. Único `(userId, idempotencyKey)` e CHECKs de nome (sem quebra de linha) e de hash.
- Coluna anulável `FinanceEntry.jobId`, com FK, índice e CHECK "solicitação **ou** serviço, nunca os dois".
- Gatilhos:
  - `FinanceEntry_JobOwner`: o serviço precisa ser do mesmo prestador.
  - `FinanceEntry_Immutable`: passa a proteger também o `jobId`.
  - `FinanceJob_PurgeGuard`: o serviço só é apagado com a conta excluída.
- Nenhuma alteração de dados existentes. Antes do `COMMIT`, confere os 8 gatilhos ligados.
- `docs/sql/finance-jobs-permissions.sql`: `omini_app` pode ler, criar e apagar `FinanceJob`. Nega renomear ou trocar o dono e nega `UPDATE (jobId)` em `FinanceEntry`. `finance-runtime-check.sql` foi ampliado (espera 8 gatilhos).
- Validação estática `scripts/finance-jobs-migration-validation.ts` no `check:migrations`, com 24 adulterações de SQL e 3 de schema recusadas em teste. A migration anterior agora é conferida contra `prisma/history/phase34-finance-payables.prisma.snapshot`.
- A exclusão de conta também apaga os serviços de fora do app do usuário.

API: rotas novas
- `GET finance/services`
- `GET finance/requests` (atendimentos concluídos para escolher)
- `GET finance/jobs`
- `POST finance/jobs` (idempotente)
- `GET finance/jobs/:jobId`

Os lançamentos aceitam `jobId` ao criar (um a um, divididos ou parcelados). O fingerprint de idempotência só inclui `jobId` quando preenchido, então repetições de clientes antigos continuam iguais.

Verificações em 2026-12-18:
- API: 451 testes passando, typecheck e `check:migrations` aprovados.
- App: 370 testes passando, typecheck aprovado.
- Repositório: lint, `check:routes` (49 rotas) e `check:secrets` aprovados.

Passos no ambiente de testes, cada um com autorização própria:
1. 2026-12-18: migration `20261219000000_finance_jobs` aplicada pelo runner controlado; `db:migrate:status` sem pendências em seguida.
2. 2026-12-18: o responsável aplicou `docs/sql/finance-jobs-permissions.sql` como administrador (SSMS, autenticação do Windows em `tcp:127.0.0.1,15433`, "Comandos concluídos com êxito"). Uma primeira tentativa conectada como `omini_app` parou na conferência 51054, sem alterar nada.
3. 2026-12-18: verificação somente leitura como `omini_app` **aprovada** (0 divergências de permissão, 8 gatilhos ativos, 0 restrições não confiáveis).
4. 2026-12-18: API de homologação reconstruída e reiniciada pelo launcher controlado; `/api/health` 200 e as rotas novas (`finance/services`, `finance/jobs`, `finance/requests`) exigindo login (401).
5. Homologar no aparelho, junto com a rodada 2.

### Rodada 4 — "Onde comprou?" nos gastos (preparada em 2026-12-18)

Pedido do responsável na homologação: uma conta a pagar deve mostrar de onde ela é (elétricas, lojas de materiais e afins). Entre usar a descrição e ter um campo próprio, o responsável escolheu **campo próprio**.

App:
- Todo gasto ganhou o campo **"Onde comprou? (opcional)"**, logo depois da descrição, com o exemplo "Elétrica Silva, loja de materiais".
  - Em "Vou pagar", a dica diz "Ajuda a lembrar a quem você vai pagar."
  - Em branco, não é enviado.
  - Ganhos não mostram o campo.
- As listas (Contas › A pagar, lançamentos do mês e serviços) mostram a loja ao lado do motivo, como "Material · Elétrica Silva". O leitor de tela diz "Comprado em Elétrica Silva".
- O campo pode ser alterado depois. Um gasto dividido em vários motivos e um gasto parcelado levam a mesma loja em todas as partes.

Dados — migration aditiva `20261220000000_finance_supplier` (aplicada no banco de testes em 2026-12-18):
- Coluna anulável `supplierName` NVARCHAR(80) em `FinanceEntry`, com CHECK: só em gastos, uma linha, ao menos 1 caractere.
- A mesma coluna em `FinanceEntryRevision`, para o histórico guardar a loja, com CHECK de uma linha.
- Nenhum dado existente é alterado. Nenhum gatilho ou índice muda; antes do `COMMIT`, confere os 8 gatilhos ligados.
- `docs/sql/finance-supplier-permissions.sql`: libera `UPDATE (supplierName)` em `FinanceEntry` para `omini_app`. O histórico continua com `DENY UPDATE` na tabela inteira. `finance-runtime-check.sql` foi ampliado.
- Validação estática `scripts/finance-supplier-migration-validation.ts` no `check:migrations`, com 18 adulterações de SQL e 3 de schema recusadas em teste. A migration anterior agora é conferida contra `prisma/history/phase34-finance-jobs.prisma.snapshot`.

Verificações em 2026-12-18: API com 455 testes passando; app com 372; lint, typecheck, `check:migrations`, `check:routes` e `check:secrets` aprovados.

API: `supplierName` é aceito ao criar (um a um, dividido ou parcelado) e ao editar. O fingerprint de idempotência só o inclui quando preenchido, então repetições de clientes antigos continuam iguais.

Passos no ambiente de testes, cada um com autorização própria:
1. 2026-12-18: migration `20261220000000_finance_supplier` aplicada pelo runner controlado; `db:migrate:status` sem pendências em seguida.
2. 2026-12-18: o responsável aplicou `docs/sql/finance-supplier-permissions.sql` como administrador (SSMS, autenticação do Windows em `tcp:127.0.0.1,15433`, "Comandos concluídos com êxito").
3. 2026-12-18: verificação somente leitura como `omini_app` **aprovada** (0 divergências de permissão, 8 gatilhos ativos, 0 restrições não confiáveis).
4. 2026-12-18: API de homologação reconstruída e reiniciada pelo launcher controlado; `/api/health` 200 e as rotas de finanças exigindo login (401).
5. Homologar no aparelho.

#### Ajustes de tela pedidos na homologação da rodada 4 (2026-12-18)

Só app; sem mudança de API ou banco.

- **Gasto mostra o motivo e a loja no título:** "Material · Elétrica Silva" em destaque; a descrição vem logo abaixo, e some quando é só o nome do motivo. Vale para Contas, lançamentos do mês e serviços.
- **Datas pelo calendário:** "Outra data" abre um calendário do mês (setas para mês anterior e próximo, hoje marcado, toque no dia). Não há mais digitação de data. Datas que não podem ser no futuro (do gasto, do serviço, do pagamento ou recebimento) não deixam escolher dias depois de hoje.
- **Contas (A pagar / A receber) reorganizada:** total em destaque no topo ("TOTAL A PAGAR", quantas contas e quantas vencidas, e a instrução de uso); contas agrupadas em Vencidas (ou Atrasadas), Nos próximos 7 dias e Mais para frente, cada grupo com quantidade e soma; cada conta em um cartão com título, valor, uma etiqueta de vencimento ("Vence amanhã", "Venceu em 10/12/2026, há 8 dias") e o botão "Marcar como pago".
- Verificações: app 374 testes (2 novos: calendário e agrupamento de Contas), lint, typecheck e `check:routes` aprovados.

#### Segunda leva de ajustes de tela (2026-12-18)

Só app; sem mudança de API ou banco.

- **Calendário em janela:** "Outra data" abre o calendário por cima da tela; tocar no dia escolhe e fecha, tocar fora (ou no X) fecha sem mudar nada. O botão passa a mostrar o dia escolhido (ex.: "15/11/2026").
- **Motivo do gasto como lista que desce:** campo com setinha; ao tocar, a lista desce logo abaixo com animação e a seta gira. Num gasto novo dá para marcar mais de um e tocar em "Pronto"; ao editar, escolher um já fecha a lista.
- **Novo gasto / Novo ganho em 3 blocos numerados:** 1 "O que você gastou" (ou recebeu): valor, motivo, descrição, loja ou cliente. 2 "Pagamento" (ou Recebimento): situação, datas, parcelas, forma de pagamento. 3 "Serviço".
- **Serviço obrigatório no gasto novo** (decisão do responsável): nada vem marcado; é preciso escolher "Atendimento do app", "Serviço de fora do app" ou "Gasto geral (sem serviço)". Sem escolha, ao salvar aparece "Escolha de qual serviço é o gasto, ou marque “Gasto geral”.". No ganho continua opcional ("Nenhum"). A API não mudou: "Gasto geral" envia sem ligação.
- **Comparação em tela própria** (`/provider/finance/compare?month=`): no resumo virou um botão. A tela mostra Recebido, Gastos e Saldo, cada um com barras do mês e do mês anterior e a diferença por escrito ("R$ 150,00 a mais que em novembro (+20%)"), e depois o total do ano até o mês.
- Verificações: app 376 testes (novos: serviço obrigatório, Comparação; calendário e motivos atualizados), lint, typecheck e `check:routes` (50 arquivos) aprovados.
- **Datas futuras:** o calendário de "Data do gasto" e de "Pago em" para no mês atual (são datas que já aconteceram) e agora mostra um aviso dizendo onde escolher uma data futura (marcar "Vou pagar" e usar "Quando vence?", que avança para o ano seguinte sem limite).
- **Bloco 2 (Pagamento / Recebimento) num padrão só:** cada pergunta separada por uma linha fina, na ordem: "Já pagou?" › "De uma vez ou parcelado?" (com "Em quantas parcelas?" em lista que desce) › "Quando vence?" (com o resumo das parcelas em destaque) › "Data da compra" (ou "Data do gasto" e "Paguei em outro dia" quando já pago) › "Como pagou" / "Como vai pagar" (opcional).
- Verificações finais desta leva: app 376 testes, lint, typecheck e `check:routes` aprovados.

#### Ganho e gasto do mesmo serviço em sequência (Opção 1, escolhida em 2026-12-18)

Pedido do responsável: o prestador não deve precisar lembrar de abrir outra tela para anotar o outro lado do serviço. Só app; sem mudança de API ou banco. A "Opção 2" (serviço completo numa tela só, com rota nova na API) fica para avaliar depois da homologação.

- Ao salvar um ganho ou gasto **novo ligado a um serviço** (atendimento do app ou serviço de fora), em vez de voltar aparece "Ganho anotado" / "Gasto anotado" com o que o serviço tem até agora (Recebido, Gastos, Sobrou) e a próxima pergunta:
  - depois de um ganho: "Teve gasto neste serviço?" (ou "Teve mais algum gasto…" se já tem gasto) → "Anotar gasto deste serviço" / "Não teve gasto";
  - depois de um gasto, sem ganho no serviço: "Já recebeu por este serviço?" → "Anotar ganho deste serviço" / "Anotar outro gasto deste serviço" / "Agora não";
  - depois de um gasto, com ganho: "Teve outro gasto neste serviço?" → "Anotar outro gasto deste serviço" / "Terminei".
- O formulário seguinte abre já ligado ao mesmo serviço (substitui a tela, então "voltar" leva para onde a pessoa começou). Edições e "Gasto geral" continuam voltando direto.
- Verificações: app 377 testes (novo: fluxo ganho ↔ gasto do mesmo serviço), lint, typecheck e `check:routes` aprovados.

### Rodada 5 — Clientes e clientes em atraso (2026-12-18)

Pedido do responsável, a partir de um teste com um possível usuário: escrever o nome do cliente a cada ganho é ruim; ele quer cadastrar os clientes (nome e CPF ou CNPJ, para recibos e para agilizar) e acompanhar quem está em atraso, com a opção de quitar quando o cliente pagar.

**Regra do número do cliente nas solicitações:** não há conflito. Essa regra (fase 2.5) diz que o telefone do cliente do app só é consultado depois do aceite e por autorização dele, a cada toque e só na memória, e nunca é gravado. O cadastro de clientes guarda **só nome e CPF/CNPJ**, sem telefone, endereço ou e-mail. O validador da migration recusa qualquer coluna de contato nessa tabela. Um ganho ligado a um atendimento do app continua trazendo só o nome que já vinha na solicitação; o prestador pode, se quiser, cadastrá-lo como cliente ("Cadastrar Fulano como cliente").

**Banco** (`20261221000000_finance_clients`, só aditiva, preparada e **não aplicada**):

- Nova tabela `FinanceClient`: dono, nome (até 80, uma linha), `document` opcional `VARCHAR(14)`, chave de idempotência e `version`. O documento fica sem pontuação: CPF com 11 dígitos, ou CNPJ com 14 caracteres (os 12 primeiros podem ter letras, como no CNPJ alfanumérico da Receita a partir de julho de 2026; os 2 últimos são dígitos).
- `FinanceEntry.clientId` e `FinanceEntryRevision.clientId` são opcionais, e `clientId` só vale para ganhos (CHECK).
- Gatilhos novos:
  - `FinanceEntry_ClientOwner`, na inclusão e na alteração: o cliente tem de ser do mesmo prestador;
  - `FinanceClient_Immutable`: dono, chave e data de criação nunca mudam, e a versão sobe de um em um;
  - `FinanceClient_PurgeGuard`: um cliente só sai junto com a conta.
- A exclusão de conta também apaga `FinanceClient`, depois dos lançamentos.
- Permissões (`docs/sql/finance-clients-permissions.sql`):
  - SELECT, INSERT e DELETE em `FinanceClient`;
  - UPDATE só em nome, documento, versão e data de alteração;
  - UPDATE em `FinanceEntry.clientId`.
- A verificação somente leitura agora espera 11 gatilhos.

**API:**

- `GET /finance/clients`: clientes de A a Z, até 500.
- `POST /finance/clients`:
  - aceita CPF/CNPJ com ou sem pontuação e valida os dígitos verificadores (inclusive do CNPJ com letras);
  - um mesmo documento só pode estar em um cliente do prestador; o contrário dá 409 `CLIENT_DOCUMENT_TAKEN`, dizendo de quem é;
  - repetir com a mesma chave devolve o mesmo cliente.
- `PATCH /finance/clients/:id`: corrige nome ou documento pela versão. Repetir a mesma alteração devolve o cliente.
- Ganho com `clientId`: o servidor confere o dono (422 `CLIENT_NOT_FOUND`) e copia o nome atual do cliente para `clientName`. Assim o lançamento e o histórico guardam o nome daquele dia, e corrigir o cadastro não reescreve lançamentos antigos. `clientId` só entra no fingerprint quando preenchido.
- `POST /finance/entries/receive-many` ("Cliente pagou"):
  - de 1 a 50 ganhos a receber, `{id, version}`, marcados como recebidos no mesmo dia (hoje ou antes);
  - é tudo ou nada: um item que não está mais a receber, ou com versão velha, recusa o pedido inteiro;
  - cada ganho recebe sua própria revisão RECEIVE, com chave derivada; repetir devolve o mesmo resultado sem gravar de novo.

**App:**

- **Campo Cliente no ganho:** o texto livre virou uma lista que desce, com "Sem cliente", os clientes cadastrados (com CPF/CNPJ embaixo do nome), busca pelo nome a partir de 7 clientes e, no fim, "Cadastrar novo cliente".
  - Sem nenhum cliente cadastrado, o campo mostra "Cadastrar cliente".
  - O cliente cadastrado ali já fica escolhido.
  - Um nome que veio de um atendimento do app, ou de um ganho antigo digitado, continua aparecendo, com "Cadastrar Fulano como cliente".
- **Janela "Cadastrar cliente":**
  - nome;
  - "CPF (pessoa)", "CNPJ (empresa)" ou "Não informar";
  - campo com máscara (CPF no teclado numérico; CNPJ aceita letras);
  - validação dos dígitos antes de enviar;
  - aviso para não guardar telefone nem endereço.
- **Tela Clientes** (`/provider/finance/clients`, botão "Clientes" no resumo): lista com busca, documento e quanto cada um ainda deve, com destaque vermelho se estiver em atraso. Tocar no cliente abre a mesma janela para corrigir.
- **Tela Clientes em atraso** (`/provider/finance/overdue`):
  - Como se chega:
    - pelo cartão vermelho "Clientes em atraso" no resumo, que só aparece quando há atraso;
    - por "Ver atrasados por cliente" em Contas › A receber.
  - Topo: total em atraso, quantos clientes e quantos valores.
  - Um cartão por cliente, do atraso mais antigo para o mais novo:
    - quanto deve e desde quando ("desde 28/11/2026 (há 20 dias)");
    - quanto mais ainda vai vencer;
    - "Ver os valores", com o "Marcar como recebido" de cada um;
    - o botão **"Cliente pagou"**.
  - Como os ganhos são agrupados: os de cliente cadastrado ficam juntos mesmo com o nome corrigido, e os antigos ficam pelo nome digitado. Os sem cliente vêm por último, sem "Cliente pagou", com o aviso para escolher o cliente em cada um.
  - O botão "Cliente pagou" abre uma janela que pergunta:
    - "O que o cliente pagou?" (só os atrasados ou tudo o que ele deve), quando ele também tem valores a vencer;
    - "Quando recebeu?" (Hoje, Ontem ou Outra data).
  - A mesma janela mostra a lista do que vai ser marcado e "Confirmar: recebi R$ X". Tudo é marcado de uma vez.
  - Com "Ocultar valores", os valores somem também dos botões.

**Verificações:**

- API (suíte completa: 461 testes aprovados):
  - testes novos de clientes (validação, duplicidade, dono, cliente no ganho e na edição, histórico) e de "Cliente pagou" (tudo ou nada, repetição, data futura, outra conta);
  - testes de CPF/CNPJ e de escopo do repositório;
  - contrato estático da migration e das permissões, incluindo tentativas de adulteração;
  - a exclusão de conta apaga os clientes.
- App: 380 testes, com estes novos:
  - escolher, buscar e cadastrar cliente com CPF validado;
  - tela Clientes com CNPJ com letras, documento repetido e edição;
  - Clientes em atraso com "Cliente pagou".
- Lint, typecheck e `check:routes` (52 arquivos) aprovados.

**Primeira tentativa de aplicação (2026-12-18), falhou sem deixar nada no banco:** o SQL Server recusou a migration com o erro 2714. A migration criava a restrição `FinanceEntry_client_check` (cliente só em ganho), mas esse nome já era usado pela restrição de `clientName` da rodada 1. Uma consulta somente leitura, autorizada, confirmou duas coisas: a transação foi desfeita (nenhuma tabela, coluna ou gatilho novo ficou no banco), e a tentativa ficou registrada como falha em `_prisma_migrations`.

O que foi corrigido:
- a nova restrição passou a se chamar `FinanceEntry_clientId_check`;
- novo validador estático (`scripts/migration-object-names.ts`, chamado em `check:migrations` e nos testes): percorre todas as migrations em ordem e recusa reaproveitar nome de tabela, restrição ou gatilho ainda em uso. Ele pegaria esse erro antes de qualquer execução.

Para reaplicar, é preciso antes marcar a tentativa como desfeita (`prisma migrate resolve --rolled-back`, só no banco de testes e com autorização).

**Aplicada no banco de testes (2026-12-18), em três passos, cada um com autorização:**
1. Tentativa marcada como desfeita (`migrate resolve --rolled-back`). Atenção: depois disso, o `migrate status` respondeu "sem pendências" sem listar a migration como pendente, então o resultado precisa ser confirmado por consulta.
2. `deploy` da versão corrigida.
3. Consulta somente leitura: a tentativa de 19:43 UTC aparece como desfeita, a de 20:37 UTC como concluída (1 passo), e `FinanceClient`, as duas colunas `clientId` e os 3 gatilhos novos existem.

**Pendências desta rodada:**

- Ambiente de testes: CONCLUÍDO em 2026-12-18 (migration aplicada, permissões rodadas pelo responsável, verificação somente leitura com 0 divergências, 11 gatilhos e 0 restrições não confiáveis, API de homologação reiniciada). Ordem seguida:
  1. aplicar a migration;
  2. rodar as permissões como admin;
  3. rodar a verificação somente leitura;
  4. recompilar e reiniciar a API de homologação.
- A política de privacidade precisa citar que o prestador pode guardar nome e CPF/CNPJ dos próprios clientes (dado de terceiros, finalidade: controle e recibos).
- O recibo em si ainda não existe; o cadastro deixa os dados prontos para ele.

#### Ajustes de digitação pedidos na homologação da rodada 5 (2026-12-18)

Só app; sem mudança de API ou banco. Valem para o app inteiro, não só para Finanças.

- **Teclado cobrindo o campo (iPhone):** o cálculo de rolagem do React Native supõe que a área rolável começa no topo da tela; a do Omini começa abaixo da área segura (relógio e câmera), e o campo ficava escondido atrás do teclado. `KeyboardScroll` agora mede no iPhone a posição real do campo na tela e rola o que faltar até ele ficar acima do teclado, com folga. O Android continua com o comportamento anterior.
- **Campo que cresce enquanto digita:** quando o texto ganha uma linha nova, o campo é levado de novo para cima do teclado.
- **Texto longo visível por inteiro:** novo `wrap` no `OminiInput` para campos de uma linha só que podem ser longos. O texto quebra em várias linhas na tela; "Enter" fecha o teclado, e uma quebra de linha colada vira espaço (o banco continua sem quebras de linha). Aplicado em:
  - Seu nome (cadastro);
  - Nome do cliente;
  - Nome do novo serviço;
  - Descrição do ganho/gasto;
  - Onde comprou;
  - Como você chama esse serviço;
  - Nome profissional;
  - Nome do outro serviço.

  E-mail, senha, códigos, telefone, valor, CPF/CNPJ e buscas continuam em uma linha. Os campos de texto longo já eram de várias linhas.
- Verificações: app 381 testes (novo: campo que quebra linha), lint e typecheck aprovados.

#### Cliente em destaque nos serviços de fora do app (homologação da rodada 5, 2026-12-18)

Pedido na homologação: o nome do serviço de fora do app era usado como nome do cliente ("Cliente dona Maria"). Com clientes cadastrados, o cliente passa a vir primeiro e o serviço vira a descrição do que foi feito. Escolhida a **opção A**: o cliente vem dos ganhos do serviço, sem coluna nova nem migration.

- **Regra:** o cliente de um serviço de fora do app é o do ganho ativo mais recente que tenha cliente (por data, criação e id). Para um cliente cadastrado, vale o nome atual do cadastro; senão, o nome digitado. Gastos, ganhos sem cliente e itens na lixeira não contam. Enquanto nenhum ganho tiver cliente, aparece só o nome do serviço. Um atendimento do app usa o cliente da própria solicitação.
- **API:** `FinanceJob.clientName` e `FinanceServiceSummary.clientName` (`string | null`), preenchidos por uma única leitura (`jobClients`: `ROW_NUMBER` por serviço, `LEFT JOIN` em `FinanceClient` do mesmo dono). Usa só permissões de leitura que o `omini_app` já tem; nenhuma mudança de banco.
- **App:**
  - Cartão em Serviços: cliente em negrito, "Serviço: Instalação" embaixo, depois a origem e a data.
  - Tela do serviço: título com o cliente, subtítulo "Serviço de fora do app: Instalação".
  - Ao abrir ou anotar um valor ligado ao serviço: o cliente e "Serviço: Instalação".
  - Depois de salvar: "Cliente: Dona Maria" acima do serviço.
  - "Qual serviço?": opções no formato "Dona Maria · Instalação".
  - Serviço novo: a pergunta virou "Qual serviço você fez?" (ex.: "Instalação de ar-condicionado"). A dica muda conforme o tipo: num ganho, o cliente vai no campo Cliente; num gasto, ele aparece quando o ganho for anotado.
- **Verificações:** API 464 testes (novos: a regra do cliente e o SQL da leitura); app 383 testes (novos: cliente em destaque e escolha por cliente · serviço); lint e typecheck aprovados.
- **API de homologação:** reconstruída e reiniciada em 2026-12-18 pelo launcher controlado (health 200; `finance/services` e `finance/jobs` sem login 401). Falta homologar no aparelho.

#### Um campo só para o que foi feito, cliente obrigatório no serviço novo e busca de cliente (homologação, 2026-12-18)

Pedido na homologação: no ganho, "Descrição" e "Qual serviço você fez?" eram a mesma coisa. Depois veio: "O nome do serviço deve ser o do cliente; a descrição deve vir do campo do que foi feito". Pedida também uma busca ao procurar o cliente. Só app; sem mudança de API ou banco.

- **Ganho:**
  - O campo "Descrição" passou a se chamar "Qual serviço você fez?" ("Do que foi esse ganho?" na categoria Outros), com a mensagem de erro no mesmo tom.
  - Ao marcar "Serviço de fora do app" › "Novo serviço", não há mais campo próprio: o serviço novo recebe como nome o que foi escrito nesse campo (até 80 caracteres; o campo se limita a isso nesse caso) e aparece com o nome do cliente.
  - Para isso, o **cliente passa a ser obrigatório** só nesse caso: o campo vira "Cliente" e, sem ele, aparece "Escolha o cliente. O serviço novo aparece com o nome dele."
  - Escolher um serviço existente preenche "Qual serviço você fez?" quando está vazio; um ganho novo aberto pela tela do serviço já vem preenchido.
- **Gasto:** continua com "Descrição (opcional)" (o que foi comprado). O serviço novo criado num gasto ainda pede "Qual serviço você fez?", porque o gasto não tem cliente.
- **Busca de cliente:** a caixa "Procurar cliente pelo nome" aparece sempre que há clientes, ao escolher o cliente no ganho e na tela Clientes (antes, só a partir de 7).
- **Verificações:**
  - App: 383 testes, lint e typecheck aprovados.
  - Na primeira rodada completa, um teste de outra área (marketplace/solicitações) falhou por lentidão. Rodado de novo, sozinho (111/111) e na suíte inteira (383/383), passou.

#### Seção Serviço do ganho repaginada: cliente só no serviço de fora do app (homologação, 2026-12-18)

Pedido na homologação: tirar do ganho a lista "Qual serviço?" (serviços existentes + "Novo serviço"). A escolha e o cadastro do cliente passam a aparecer só quando o serviço é "Serviço de fora do app". No atendimento do app, o cliente vem do aceite. O card em Contas avisa quando o valor é de serviço de fora do app. Decisões do responsável: cada ganho de fora do app **cria o próprio serviço**, e o cliente é **obrigatório** nesse caso. Só app; sem mudança de API ou banco.

- **Ganho aberto por Finanças (passo 3 "Serviço"):**
  - **Nenhum:** não pergunta cliente.
  - **Atendimento do app:** ao escolher o atendimento, mostra "Cliente: …" com o nome de quem aceitou, sem campo para escolher.
  - **Serviço de fora do app:** sem lista de serviços; abre o campo "Cliente" (lista com busca e "Cadastrar novo cliente"), obrigatório ("Escolha o cliente ou cadastre um novo."). Ao salvar, cria um serviço novo com o que foi escrito em "Qual serviço você fez?" e liga o ganho a ele.
  - Trocar o tipo de serviço limpa o cliente escolhido. Passar de gasto para ganho com um serviço de fora do app escolhido não mantém o serviço do gasto.
- **Ganho já ligado a um serviço de fora do app** (aberto pela tela do serviço ou editado): o campo "Cliente (opcional)" continua no passo 1. Um segundo valor do mesmo serviço (ex.: o restante) se anota pela tela do serviço.
- **Ganho ligado a uma solicitação** (pelo atendimento): o cartão "LIGADO À SOLICITAÇÃO CONCLUÍDA" mostra "Cliente: …"; não há mais campo de cliente.
- **Gasto:** sem mudança. Continua escolhendo o serviço de fora do app na lista ("Cliente · serviço") ou criando um novo pelo nome.
- **Cards:** o lançamento (Lançamentos do mês) e o card de Contas (A receber/A pagar) de um ganho ligado a serviço de fora do app mostram a linha "Serviço de fora do app", com o ícone de maleta. Ela também entra no texto lido pelo leitor de tela.
- **Verificações:** app 384 testes (novo: aviso no card de Contas; os do fluxo de cliente e serviço foram refeitos para a tela nova), lint e typecheck aprovados.

#### Card de atendimento do app em Serviços abre a tela financeira (homologação, 2026-12-18)

Problema relatado: em Finanças › Serviços, tocar no card de um atendimento do app abria a solicitação, e não o financeiro. Só app; usa a leitura que já existia (`GET finance/requests/:requestId`, mais o detalhe da solicitação para o cabeçalho).

- O card de um atendimento do app abre `/provider/finance/service?requestId=…`, a mesma tela financeira dos serviços de fora do app. A tela mostra:
  - o cliente no título e "Atendimento do app: …" embaixo;
  - quanto sobrou;
  - Ganhos e Gastos, cada valor abrindo a sua edição.
- Um atendimento aceita um ganho só. Depois de anotado, o botão "Ganho" some e aparece o aviso para tocar no valor para mudar. "Gasto" abre o formulário já ligado à solicitação.
- "Ver a solicitação" no fim da tela leva à solicitação.
- Verificações: app 384 testes (o teste do card foi refeito: edição do ganho, gasto ligado e volta à solicitação), lint e typecheck aprovados.

#### Botão "Editar" nos valores da tela do serviço — desfeito (2026-12-18)

Foi pedido um botão "Editar" em cada ganho e gasto da tela do serviço. Depois de ver, o responsável pediu para desfazer porque "ficou sem sentido". O código voltou ao que era antes: o card do valor abre a edição ao ser tocado. App: 384 testes, lint e typecheck aprovados.

#### Serviços: último cadastrado primeiro e busca pelo nome (homologação, 2026-12-18)

Pedido: a lista de Serviços parecia em ordem alfabética. Ela ordenava pela data do último valor anotado e, no mesmo dia, pelo nome. O pedido foi pôr o último cadastrado em cima e incluir uma busca pelo nome. Muda a API (só leitura, sem mudança de banco) e o app.

- **Ordem (API, `GET finance/services`):**
  - O serviço de fora do app conta pelo momento em que foi criado.
  - O atendimento do app conta pelo cadastro do seu primeiro valor ativo.
  - O mais novo vem primeiro. Anotar um valor novo num serviço antigo não o leva para cima.
  - `linkTotals` passou a trazer `MIN(createdAt)` e a ordenar por ele (`ORDER BY MIN([createdAt]) DESC`). Desempate: data do último valor, depois o nome.
- **Busca (app):** a caixa "Procurar pelo nome do cliente" aparece quando há serviços.
  - Acha pelo nome do cliente e também pelo que foi feito (para serviço ainda sem cliente).
  - Ignora acentos e maiúsculas.
  - Sem resultado, mostra "Nenhum serviço encontrado com esse nome."
  - Sem busca, mostra o aviso "Os últimos cadastrados aparecem primeiro."
- **Verificações:**
  - API: 465 testes (novo: a ordem por cadastro; o do SQL confere `MIN([createdAt])` e a ordenação).
  - App: 385 testes (novo: ordem e busca).
  - Lint e typecheck aprovados.
- **API de homologação:** reconstruída e reiniciada em 2026-12-18 pelo launcher controlado (health 200; `finance/services` e `finance/requests/:id` sem login 401).

### Rodada 6 — Recibo para entregar ao cliente (PROPOSTA, aguardando aprovação, 2026-12-19)

Pedido na homologação: emitir, pela tela Serviços, o recibo que o prestador entrega ao cliente. Pesquisa de lei e de mercado apresentada em 2026-12-18. O responsável escolheu a **opção B**: recibo registrado no servidor, com número, e PDF compartilhado. Não escolheu o aviso de nota fiscal (opção C).

**Base legal**
- Código Civil, art. 320: valor e espécie, nome de quem pagou, tempo e lugar do pagamento, assinatura de quem recebeu. Vale como documento particular.
- Art. 319: o cliente tem direito ao recibo.
- MP 2.200-2, art. 10, §2º: documento eletrônico com autoria e integridade comprováveis.
- O recibo não substitui nota fiscal. O texto do recibo não diz que é nota.

**Banco** (migration `20261222000000_finance_receipts`; aplicar só no banco de testes, com autorização)
- `FinanceIssuer`, um por prestador. São os "dados do recibo":
  - nome (começa com o nome profissional);
  - CPF/CNPJ opcional, com a mesma validação dos clientes;
  - cidade e UF;
  - versão.
- `FinanceReceipt`:
  - **Ligação:** entrada.
  - **Número:** sequencial por prestador, único (prestador + número) e nunca reaproveitado.
  - **Código de conferência:** aleatório e único.
  - **Retrato do recibo no momento da emissão:** valor, data do recebimento, o que foi feito, nome e documento de quem pagou, forma de pagamento, nome e documento do prestador, cidade e UF, emitido em.
  - **Idempotência:** chave e hash.
  - **Cancelamento:** `canceledAt` e motivo opcional.
- Regras gravadas no banco:
  - um recibo ativo por lançamento (índice único filtrado);
  - o recibo não se altera, só pode ser cancelado uma vez, e não se apaga (gatilhos, como o PurgeGuard das outras tabelas);
  - `omini_app` com SELECT/INSERT e UPDATE só de `canceledAt`/`cancelReason` (script de permissões rodado pelo usuário como admin).
- A exclusão de conta apaga recibos e dados do recibo junto com o resto das finanças (ajustar o script e o teste da exclusão).

**API**
- `GET/PUT finance/issuer`: dados do recibo.
- `POST finance/entries/:id/receipt`: emite. Só para ganho **já recebido** e fora da lixeira. É idempotente: repetir devolve o mesmo recibo.
- `GET finance/receipts/:id` e o recibo ativo dentro do detalhe do lançamento.
- `POST finance/receipts/:id/cancel`: cancela.
- Lançamento com recibo ativo:
  - não pode ir para a lixeira;
  - não pode mudar valor, data de recebimento, cliente ou "o que foi feito" (409, com mensagem pedindo para cancelar o recibo antes).
  - Os demais campos continuam livres.

**App**
- Tela do serviço (Finanças › Serviços › serviço): cada ganho recebido tem o botão **"Emitir recibo"**, ou **"Ver recibo"** quando já existe. Ganho "a receber" não emite; o app explica que precisa estar recebido.
- **Primeira vez:** abre "Dados do recibo" (nome, CPF/CNPJ, cidade), já preenchidos com o que o app conhece. Depois ficam em Finanças › Dados do recibo.
- **Tela do recibo:**
  - **Conteúdo:**
    - "RECIBO Nº 0001";
    - o valor e o valor por extenso;
    - "Recebi de … a quantia de … referente a …";
    - a forma de pagamento;
    - cidade e data;
    - nome e documento do prestador;
    - "Emitido eletronicamente pelo Omini · código …".
  - **Botões:** "Enviar ao cliente" (PDF pelo compartilhar do celular: WhatsApp, e-mail…) e "Cancelar recibo", com confirmação. Recibo cancelado aparece como "CANCELADO".
- Valor por extenso em reais e centavos, numa função compartilhada e testada.
- **Bibliotecas novas** (autorizadas na escolha da opção B; versão indicada pelo Expo SDK 58; já existem no Expo Go, sem nova build): `expo-print` (PDF a partir de HTML) e `expo-sharing`.

**Pendente junto:** a política de privacidade deve citar o CPF/CNPJ de clientes e do prestador nos recibos.

**Entrega:** B1 banco (migration + permissões + validação), B2 API, B3 app. Um checkpoint por bloco.

#### Rodada 6 — B1 banco (preparado em 2026-12-19, NÃO aplicado)

Desenho aprovado pelo responsável em 2026-12-19 ("Aprovo, começar"), com o bloqueio de edição enquanto houver recibo ativo.

- **Schema:** modelos `FinanceIssuer` (chave = `userId`) e `FinanceReceipt`. Relações novas só em `User` (`financeIssuer`, `financeReceipts`) e `FinanceEntry.receipts`.
  - Snapshot anterior: `prisma/history/phase34-finance-clients.prisma.snapshot`. A validação da rodada 5 passou a usá-lo.
- **Migration `20261222000000_finance_receipts`** (só ASCII, uma transação, guardas de banco e porta 15433, nunca `GO`):
  - duas tabelas, com CHECKs de linha única, CPF/CNPJ, UF, código de 10 caracteres, valor > 0 e cancelamento coerente;
  - números únicos por prestador; código único; idempotência por prestador;
  - índice único filtrado `FinanceReceipt_active_entry_key`: um recibo ativo por ganho;
  - FKs `NO ACTION`.
- **Gatilhos novos (o total vai de 11 para 17):**
  - `FinanceReceipt_Consistent` (51031): só emite para ganho recebido do mesmo prestador, com o mesmo valor e a mesma data.
  - `FinanceReceipt_Immutable` (51032): nada muda, só cancela, uma vez.
  - `FinanceReceipt_PurgeGuard` (51033): só apaga com a conta, ou cancelado junto com o ganho purgado da lixeira.
  - `FinanceEntry_ReceiptLock` (51034): com recibo ativo, o ganho não vai para a lixeira nem muda valor, situação, data do recebimento, "o que foi feito", forma de pagamento ou cliente.
  - `FinanceIssuer_Immutable` (51035) e `FinanceIssuer_PurgeGuard` (51036).
- **Permissões** (`docs/sql/finance-receipts-permissions.sql`, rodar como admin depois da migration):
  - `FinanceIssuer`: SELECT/INSERT/DELETE e UPDATE dos dados.
  - `FinanceReceipt`: SELECT/INSERT/DELETE, UPDATE só de `canceledAt`/`cancelReason`, DENY nas demais colunas.
  - Nada muda em `FinanceEntry`.
- **Verificação somente leitura** (`docs/sql/finance-runtime-check.sql`): agora espera 17 gatilhos e confere as permissões novas.
- **Verificações:**
  - `check:migrations` ok; o novo contrato recusa 27 alterações do SQL e 4 do schema.
  - API 467 testes; typecheck e lint ok.
  - Nada foi executado no banco.
- **Ordem para aplicar no banco de testes (cada passo com autorização):**
  1. `npm.cmd run db:migrate:status` e `db:migrate:deploy` em `apps/api` (usa `.env.migrations`; o script recusa qualquer alvo que não seja 127.0.0.1:15433/OminiDB/omini_migrator).
  2. O responsável roda `finance-receipts-permissions.sql` como admin no SSMS (`tcp:127.0.0.1,15433`, autenticação Windows).
  3. Verificação somente leitura como `omini_app`.
- **Aplicada no banco de testes em 2026-12-19** (autorizada): o status listava só `20261222000000_finance_receipts` como pendente (nomes conferidos sem mostrar a saída bruta); `db:migrate:deploy` concluído; o status depois não lista nenhuma pendente. Falta: permissões (responsável, como admin) e verificação somente leitura.
- **B1 CONCLUÍDO no banco de testes (2026-12-19):** permissões rodadas pelo responsável como admin; verificação somente leitura como `omini_app` APROVADA (0 divergências de permissão, 17 gatilhos ativos, 0 restrições não confiáveis). Próximo: B2 API.

#### Rodada 6 — B2 API (2026-12-19, pronto; aguarda reinício autorizado da API de homologação)

**Rotas novas** (todas privadas, do próprio prestador; de outra conta é 404):
- `GET finance/issuer`: dados do recibo salvos (ou `null`) e uma sugestão para preencher, com o nome profissional e a primeira cidade atendida.
- `PUT finance/issuer`:
  - salva os dados (nome, CPF/CNPJ opcional, cidade, UF);
  - na primeira vez vai com `version: null`, depois com a versão atual;
  - repetir o mesmo envio devolve o mesmo resultado.
- `POST finance/entries/:id/receipt`: emite o recibo, com chave de idempotência.
  - Só para ganho **recebido** e fora da lixeira. Senão, 409 `NOT_RECEIVED` ou `ENTRY_DELETED`.
  - Precisa dos dados do recibo preenchidos (409 `ISSUER_REQUIRED`).
  - Um recibo ativo por ganho (409 `RECEIPT_ALREADY_ISSUED`, com o id).
  - **Quem pagou:**
    - com cliente cadastrado, vem dele (nome atual e CPF/CNPJ);
    - senão, do `payerName`/`payerDocument` enviado ou do nome digitado no ganho;
    - sem nome nenhum: 422 `PAYER_REQUIRED`.
  - **Número:** sequencial por prestador. A leitura do maior número trava a faixa até o fim da transação; se duas emissões colidirem, a tentativa se repete.
  - **Código:** 10 caracteres sem 0/O/1/I.
- `GET finance/receipts/:id`: um recibo.
- `POST finance/receipts/:id/cancel`:
  - cancela, com motivo opcional (uma linha, até 120);
  - cancelar de novo devolve o recibo como está.

**Respostas que ganharam campo** (opcional nos tipos, para o app atual continuar funcionando):
- o detalhe do lançamento traz `receipts`: todos os recibos do ganho, o mais novo primeiro;
- os ledgers de solicitação e de serviço de fora trazem `receipts`: os ativos, com id, ganho e número.

**Bloqueio** (409 `RECEIPT_ACTIVE`, "Este valor tem o recibo Nº 0001. Para …, cancele o recibo antes."):
- com recibo ativo, o ganho não muda valor, situação, data do recebimento, "o que foi feito", forma de pagamento nem cliente;
- também não vai para a lixeira;
- a data do serviço e a categoria continuam livres;
- se o cliente cadastrado foi renomeado depois, o ganho mantém o nome com que o recibo saiu.

**Remoção:**
- **Lixeira:** a purga apaga primeiro os recibos (sempre cancelados) dos ganhos que vencem os 30 dias.
- **Exclusão de conta:** apaga os recibos antes das revisões e dos lançamentos, e os dados do recibo por último. Cada passo só roda onde a tabela existe.

**Tipos compartilhados:**
- `FinanceIssuer*`, `FinanceReceipt`, `FinanceReceiptRef`;
- `financeIssuerProblems`;
- `formatReceiptNumber` ("0001") e `formatReceiptCode` ("ABCDE-23456").

**Verificações:**
- API 475/475; app 385/385; typecheck e lint ok.
- Testes novos:
  - dados do recibo;
  - emissão e cópia do conteúdo;
  - idempotência;
  - bloqueio e cancelamento;
  - numeração que não reaproveita;
  - purga;
  - quem pagou;
  - ledgers;
  - SQL do repositório;
  - exclusão de conta.
- O cliente Prisma foi regenerado (gerador JS, sem motor nativo).
- **API de homologação reiniciada em 2026-12-19** (autorizada): build ok, saúde 200, `finance/issuer`, `finance/receipts/:id` e `finance/services` respondem 401 sem sessão (as rotas novas existem e estão protegidas). Tarefa da API: `beh63jgfl`. Próximo: B3 app.

#### Rodada 6 — B3 app (2026-12-19, pronto; falta homologar no aparelho)

**Bibliotecas (autorizadas na opção B):** `expo-print ~58.0.9` (cria o PDF a partir de HTML) e `expo-sharing ~58.0.24` (abre o menu de compartilhar do celular). Plugin `expo-sharing` no `app.json`. Ambas fazem parte do Expo Go.

**Telas novas** (`src/finance/receipts.tsx`, rotas `/provider/finance/receipt` e `/provider/finance/issuer`):
- **Finanças › Dados do recibo:** nome (já vem preenchido com o nome profissional), CPF ou CNPJ opcional e cidade (já vem com a primeira cidade atendida). Avisa para não colocar telefone nem endereço, e que mudar vale só para os próximos recibos.
- **Recibo:**
  - Aberto a partir de um ganho sem recibo: antes do primeiro recibo pede os dados do recibo; depois mostra "CONFIRA ANTES DE EMITIR", com o texto do recibo e o valor por extenso.
  - Se o ganho não tem cliente, pergunta "Quem pagou?" (nome e CPF/CNPJ opcional), que sai só no recibo.
  - Antes de emitir, avisa o que fica travado depois.
  - Emitido: o recibo na tela, igual ao PDF:
    - "RECIBO Nº 0001" e o valor;
    - "Recebi de …, a quantia de … (por extenso), referente a …";
    - forma de pagamento;
    - "Cidade (UF), dia de mês de ano";
    - linha de assinatura com nome e documento;
    - "Emitido eletronicamente pelo Omini em … · código ABCDE-23456".
  - **Enviar ao cliente:** cria o PDF e abre o menu de compartilhar do celular (WhatsApp, e-mail…). Se o aparelho não permitir, pede para mostrar o recibo na tela.
  - **Cancelar recibo:** pergunta antes e aceita um motivo opcional. Depois mostra o recibo marcado "CANCELADO" e o botão "Emitir recibo novo".
  - "Ver o ganho deste recibo" e a lista de outros recibos (cancelados) do mesmo ganho.
- **Serviço:** cada ganho recebido tem "Emitir recibo" ou "Ver recibo Nº 0001". Um ganho a receber explica que o recibo aparece quando for marcado como recebido.
- **Formulário do ganho:**
  - Com recibo ativo: o quadro "RECIBO Nº 0001 EMITIDO" explica o que fica como está no recibo, com o botão "Ver recibo".
  - Ganho recebido sem recibo: o botão "Emitir recibo deste ganho".

**Segurança e robustez:**
- No PDF, todo texto digitado é escapado em HTML.
- Uma chave de idempotência por conteúdo: tentar de novo nunca emite dois recibos.
- `RECEIPT_ALREADY_ISSUED` recarrega e mostra o recibo existente.
- `ISSUER_REQUIRED` volta aos dados do recibo.
- O app valida cada recibo e os dados do recibo antes de mostrar: documento válido, código, UF, no máximo um recibo ativo por ganho e todos do próprio ganho.
- `FinanceHeader` foi movido para `components.tsx`, para ser usado pelas duas telas.

**Verificações:**
- App 390/390: 3 testes de navegação novos e 2 da API do app.
- API 476/476.
- Typecheck e lint ok; rotas 54 ok.
- Nos testes, o expo-print e o expo-sharing são simulados em `test/setup.ts`.

**Ajuste da homologação (2026-12-19): assinatura eletrônica no lugar da linha em branco.**
- O primeiro teste no iPhone mostrou a linha de assinatura vazia. Como o recibo vai por WhatsApp e ninguém assina à mão, a linha foi trocada por um quadro (na tela e no PDF) com:
  - "Assinado eletronicamente por <nome>";
  - "<CPF/CNPJ> · em dd/mm/aaaa às hh:mm" (hora de Brasília);
  - "Código do recibo: ABCDE-23456".
- O rodapé ficou "Recibo emitido pelo aplicativo Omini."
- Base: MP 2.200-2, art. 10, §2º.
- Não existe consulta pública do código: ele identifica o recibo no Omini.
- Só muda o app: sem biblioteca nova, banco ou API.
- App 391/391, com o teste novo `finance-receipt-text.test.ts`. Typecheck e lint ok.

**Ajuste da homologação (2026-12-19): o CPF/CNPJ do cliente aparece antes de emitir.**
- Na homologação, alguns recibos saíram com o CPF do cliente e isso surpreendeu o prestador.
- Origem: o cadastro que o próprio prestador fez em Finanças › Clientes. Um ganho ligado a um cliente cadastrado copia o nome e o documento dele.
- Correção, só no app:
  - o quadro "CONFIRA ANTES DE EMITIR" busca o cliente cadastrado e mostra "Recebi de Maria Souza, CPF …, a quantia de…";
  - um aviso diz que o documento vem de Finanças › Clientes e que dá para tirá-lo de lá antes de emitir;
  - sem documento no cadastro, a tela não mostra nem o documento nem o aviso.
- A regra da API e os recibos já emitidos não mudaram.
- App 392/392, typecheck e lint ok.

**Ajuste da homologação (2026-12-19): "Outros ganhos" no lugar de "Nenhum".**
- Problema: um ganho salvo como "Nenhum" (que vinha marcado de início) não aparecia em Finanças › Serviços. Era o único jeito de registrar um ganho sem cliente, porque "Serviço de fora do app" exige o cliente.
- Decisão do responsável: trocar "Nenhum" por uma opção de outros ganhos, com um campo para escrever o que é, criando o card normalmente.
- Como ficou no ganho aberto por Finanças:
  - a pergunta "É de qual serviço?" passou a ser obrigatória, sem opção marcada de início;
  - as opções são "Atendimento do app", "Serviço de fora do app" e **"Outros ganhos"**;
  - "Outros ganhos" abre o campo "O que é esse ganho?", já preenchido com o que foi escrito no ganho, e não pede cliente;
  - ao salvar, o app cria um serviço com esse nome (uma vez só, mesmo tentando de novo) e o card aparece em Serviços;
  - depois de salvar, volta ao mês, sem perguntar pelos gastos.
- O gasto continua com "Gasto geral (sem serviço)".
- O nome é "Outros ganhos" porque a categoria do ganho já tem uma opção "Outros".
- Sem mudança na API ou no banco: o card é um serviço de fora do app.
- Ganhos já salvos como "Nenhum" continuam fora de Serviços.
- App 392/392 (8 testes atualizados e um que confere o card em Serviços), typecheck e lint ok.

**Ajuste da homologação (2026-12-19): "Emitir recibo" virou botão.**
- No serviço, "Emitir recibo" parecia informação, apagado abaixo do card. Agora é um botão escuro com ícone.
- "Ver recibo Nº 0001" virou um botão com contorno.
- No formulário do ganho, "Emitir recibo deste ganho" também é um botão escuro.
- O espaço entre o card e o botão aumentou.
- App 392/392, typecheck e lint ok.
