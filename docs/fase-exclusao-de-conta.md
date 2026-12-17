# Fase — Exclusão de conta pelo usuário

Branch: `feature/exclusao-de-conta` (a partir do estado das fases 2.8–3.1).

## Por que é bloqueante para a App Store

A diretriz **5.1.1(v)** da Apple exige que todo app que permite criar conta permita
**excluir a própria conta de dentro do app**. Sem isso, a publicação é recusada. A
exclusão também atende o direito de eliminação da **LGPD**, respeitando a retenção
mínima para obrigação legal e prevenção à fraude.

## Decisões do responsável (2026-12-13)

- **Exclusão imediata e irreversível.** Ao confirmar com a senha, a conta é
  anonimizada e desativada na hora; as sessões são encerradas. Para voltar, a
  pessoa cria uma conta nova (o e-mail é liberado).
- **Bloqueio por pendências.** Se houver solicitações **em andamento** (não
  finais), a exclusão é recusada com a lista do que falta encerrar. Protege a
  outra parte.
- **Avaliações mantidas anonimizadas.** As avaliações escritas e recebidas
  continuam, exibindo "Usuário removido" (o nome vem do `User` por join), como já
  é a política do Omini. Nada de histórico é apagado.
- **Reautenticação obrigatória** por senha antes de confirmar. A exclusão não se
  confunde com suspensão (moderação) nem com logout.

## Princípios

- **Anonimizar, não apagar.** Todas as FKs são `onDelete: NoAction`; o histórico
  (solicitações, avaliações, reputação, denúncias, sanções) permanece e passa a
  ler o `User` já anonimizado.
- **Estado próprio.** `User.deletedAt` marca a conta excluída — distinto de
  `isActive`, que a moderação alterna para suspensão.
- **Sem enumeração.** Login de conta excluída cai no erro genérico de credencial
  inválida.

## Arquitetura

- **Migração** `20261214000000_account_deletion` — aditiva: adiciona
  `User.deletedAt DATETIME2 NULL`. A anonimização dos dados é feita pela aplicação
  em tempo de execução, nunca pela migração. Validada por
  `account-deletion-migration-validation.ts` (coluna única, aditiva, com guardas
  de porta/base).
- **Endpoint** `POST /api/auth/me/delete` (corpo `{ password }`), sob `AccessGuard`.
  - `403 INVALID_PASSWORD` — senha incorreta (403, não 401, para o app não
    confundir com sessão expirada e deslogar no retry).
  - `409 ACCOUNT_DELETE_ADMIN` — a conta ainda é administradora ativa.
  - `409 ACCOUNT_DELETE_PENDING` — há solicitações em andamento (`details.pending`
    lista id, status e nome da contraparte).
  - `200 { message }` — excluída.
- **Transação de exclusão** (`PrismaAuthRepository.deleteAccount`, serializável):
  revalida a senha (aborta se mudou), recusa admin ativo ou pendências, e então:
  remove a `AuthCredential`; revoga as sessões (`AuthSession.revokedAt`);
  desativa/limpa `ProviderService`, `ProviderServiceArea`, `ProviderProfile`
  (nome → "Prestador removido", bio nula) e `ClientProfile`; e escreve no `User`
  e-mail sentinela (`excluido-<id>@removido.omini.invalid`), nome "Usuário
  removido", telefone/WhatsApp/consentimento nulos, `isActive=false`, `deletedAt`.
- **App:** em **Minha conta**, cartão **"Excluir minha conta"**
  (`DeleteAccountCard`) que explica o efeito definitivo, pede a senha, trata o
  bloqueio por pendências e, no sucesso, encerra a sessão e volta à entrada.
- **Permissões** (`docs/sql/account-deletion-runtime-permissions.sql`,
  preparado): concede ao `omini_app` o DELETE em `AuthCredential` e o UPDATE das
  colunas de anonimização. `AuthSession([revokedAt])` e os campos de contato do
  `User` já eram graváveis desde as fases de identidade e contato.

## Testes

- API HTTP (`auth.test.ts`): exige autenticação; senha errada → 403; bloqueio por
  admin e por pendências → 409 (com `details.pending`); sucesso → 200, sessão
  encerrada, credenciais antigas não entram, e-mail liberado para novo cadastro.
- Forma do repositório Prisma (`account-deletion-sql.test.ts`): aborta em senha
  obsoleta e em admin ativo sem escrever nada; mapeia a contraparte das
  pendências; anonimiza e revoga sem apagar histórico; pula escritas de prestador
  para conta só-cliente. Mais a forma do script de permissões (guarda de porta,
  escopo mínimo, sem DELETE em histórico).
- App (`session.test.ts`): sucesso limpa a sessão e envia a senha uma vez;
  rejeição mantém a sessão intacta.

## Homologação

Aprovada no aparelho em 2026-12-17, no ambiente isolado `127.0.0.1:15433/OminiDB`:

- Migração `20261214000000_account_deletion` aplicada pelo runner controlado
  (`db:migrate:deploy`), status limpo em seguida.
- Permissões de runtime aplicadas por administrador
  (`docs/sql/account-deletion-runtime-permissions.sql`) e conferidas em
  `sys.database_permissions` para `omini_app`. O `omini_migrator` não tem
  autoridade de GRANT; a tentativa com ele falhou na guarda e fez rollback total.
- API recompilada e religada pelo launcher controlado, com a rota
  `POST /api/auth/me/delete` mapeada.
- No aparelho, com conta de teste: exclusão com senha correta (volta a
  deslogado), senha errada mantém a sessão, login antigo falha, prestador some do
  catálogo, e-mail reutilizável em novo cadastro, contraparte vê "Usuário
  removido"/"Prestador removido", e os bloqueios por solicitação em andamento e
  por administrador respondem 409.

## Gate

Aprovado: código, testes automatizados e homologação no aparelho concluídos.
