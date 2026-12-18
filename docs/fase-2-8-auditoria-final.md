# Omini — auditoria final da Fase 2.8

## Escopo e evidências

Branch preservada: `feature/fase-2-8-cadastro-recuperacao-verificacao`. HEAD permanece `90cb4b1ad62a4b66411b1b86b8eb56373113ad50`; a implementação e esta revisão estão locais, sem commit/push/merge. Nenhuma branch de push remoto ou de redução de prazo de avaliações foi incorporada. Regras de reputação protegida continuam em catorze dias.

A revisão inspecionou controller/guards/configuração de Auth e Identity, adapters mobile, filas e sessão, PrismaAuth/PrismaIdentity, schema, migration pendente, permissões e testes. Foram acrescentados testes que exercitam a implementação real dos repositórios com ORM simulado; doubles não comprovam locks ou compilação SQL nativos. Nenhuma operação SQL ou envio externo foi realizado.

## 1. Problemas encontrados e classificação

| Criticidade                             | Problema observado no código                                                                                                                                                   | Correção e evidência                                                                                                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alta — disponibilidade                  | A fila anterior era um array de closures em memória. Respondia antes de persistir, perdia trabalhos com restart/crash, ignorava fila cheia e engolia falhas.                   | Outbox SQL com gravação aguardada antes de 202, capacidade global limitada e erros seguros. Testes de persistência antes da resposta, restart, capacidade, falha de armazenamento e processamento concorrente.                               |
| Média — confiabilidade                  | Falha de rede ou perda do ACK podia deixar uma recuperação sem entrega utilizável, sem retomada. Repetir ingenuamente criaria credenciais e prazos novos.                      | Retry com a mesma operação/credencial e o mesmo prazo. Lease com CAS, cinco tentativas e backoff; Idempotency-Key estável; SENT apenas após ACK positivo. Testes de falha depois do aceite, expiração, prova substituída e lease abandonado. |
| Média — isolamento mobile               | ContactApi verificava só o ID da conta; uma instância retida podia ser reutilizada depois de logout/login na mesma conta. O editor também era keyed somente pelo ID.           | Captura da geração de login, validação antes/depois do HTTP e remontagem por conta+geração. Três regressões, incluindo escrita enfileirada atrás de logout/login.                                                                            |
| Média — testes estáticos                | Ao acrescentar outra constraint de tentativas, a busca genérica por BETWEEN 0 AND 5 podia aceitar alteração indevida na primeira constraint.                                   | Verificação separada pelos nomes IdentityChallenge_attempts_check e RecoveryOutbox_attempts_check, com mutações de ambas. Nenhuma assertiva removida.                                                                                        |
| Média — concorrência do worker revisado | Promise.all rejeita antes de o executor irmão terminar, podendo soltar antecipadamente o guard local e a espera de shutdown. Identificado durante a implementação da correção. | Promise.allSettled aguarda os dois executores. Regressão bloqueia um executor, falha o outro e confirma preservação do guard/shutdown.                                                                                                       |

Não foi identificado bypass de autenticação, IDOR, auto-verificação de contato ou sobrevivência de autorização de sessão após reset na revisão/testes executados. Isso não equivale à ausência comprovada de falhas em produção ou SQL nativo.

## 2. Recuperação e fila: comportamento corrigido

1. Schema valida e normaliza o e-mail; o guard aplica limites independentemente da existência da conta. Sem transporte configurado, todos recebem a mesma indisponibilidade antes de lookup.
2. O endpoint grava RecoveryOutbox com UUID, e-mail cifrado AES-256-GCM, HMAC do destinatário e datas UTC obtidas do SQL. A forma da gravação é igual para e-mails conhecidos, inexistentes ou inativos. Só então retorna 202 neutro. Falha de gravação/capacidade retorna 503 genérico; nunca confirma envio.
3. A cifra usa IV aleatório, chave HKDF separada por finalidade e AAD do ID do trabalho. O worker também confere o HMAC do envelope. Tokens/códigos não são gravados em texto claro nem cifrados para entrega: o token é derivado em memória por HMAC com separação de domínio e o ID aleatório da operação.
4. O worker verifica a conta ativa e o contato atual. Não há consulta de existência no caminho público. Trabalhos sem conta elegível são processados sem envio e sem status público correlacionável.
5. Provas têm quinze minutos desde sua emissão, consumo único e vínculo com finalidade/destinatário. Tentativas posteriores reutilizam a prova PENDING, seu segredo e sua expiração; não recriam provas consumidas, expiradas, substituídas ou já enviadas. O TTL transmitido é o restante.
6. Polling de dois segundos retoma trabalhos após inicialização; há dois executores por processo, duzentos trabalhos ativos globalmente, lease de sessenta segundos, cinco tentativas e esperas de 60/120/180/240 segundos. Um processo encerrado deixa estado durável recuperável por lease. O prazo do trabalho é de quinze minutos; expiração/esgotamento são terminais e limpam a cifra.
7. O processamento pode se repetir dentro do orçamento de tentativas/prazo, sem promessa de entrega final ou de processamento se a API ficar fora durante toda a validade. Uma queda entre aceite do relay e ACK no banco pode reenviar o mesmo token. O relay deve honrar Idempotency-Key para evitar mensagens duplicadas; não se afirma exatamente uma vez.
8. Reset consome a prova, altera Argon2id, revoga todas as AuthSessions, consome outras provas e cancela jobs pendentes do mesmo HMAC de destinatário em uma transação Serializable. Login usa CAS do hash efetivamente validado; access/refresh antigos não passam pelo guard de sessão. Jobs novos após o commit continuam permitidos.
9. Logs do worker são mensagens fixas sem stack/erro bruto, e-mail, telefone, token ou chave. Há regressão explícita injetando esses segredos numa exceção do fornecedor.

Nenhum componente em memória é selecionável como persistência de produção. A inicialização com IDENTITY_ENABLED=false não consulta a outbox. Para desligar a capacidade após configurar relays, ambos os transportes também precisam voltar a disabled, conforme validação existente.

## 3. Cadastro, navegação e sessão auditados

- Cadastro V2 exige contato nos três perfis, com consentimento específico para Cliente/Ambos. Declarar WhatsApp não concede compartilhamento nem verificação. Prestador exclusivo persiste shareContact=false. Cadastro legado continua compatível; API V2 deve anteceder o app novo.
- hasProviderServices lê só serviço do próprio perfil; serviços pausados contam, perfil profissional inativo não autoriza entrada. Modo manual continua durante a sessão. Novo login/restauração reavalia a preferência; intenções válidas e deep links autorizados precedem a home.
- Lembrar-me usa a estrutura SecureStore existente, sem senhas. Desabilitado, login e refresh ficam em memória; reinício volta a convidado. O tombstone de revogação offline pode persistir uma credencial somente para revogar, nunca restaurar login.
- A fila de autenticação serializa refresh/logout/escritas e evita ressuscitar sessão. Estado de formulário, verificação e contato fica vinculado à conta/geração, incluindo novo login da mesma conta. Testes legados e novos foram preservados.

## 4. E-mail e telefone auditados

- Verificação privada usa usuário do guard, nunca userId/destinatário do body. HMAC inclui finalidade, conta e destinatário atual; o OTP tem seis dígitos gerados criptograficamente.
- Máximo de cinco erros por prova, cooldown de sessenta segundos, expiração de quinze minutos e limite persistente por destinatário/finalidade. Consumo e recibo são atômicos; só SENT pode ser consumida.
- O trigger invalida provas/recibos após mudança de e-mail/telefone, inclusive A→B→A, e consome provas de contas desativadas. Confirmação não verifica WhatsApp; SMS prova posse do número, não conta WhatsApp.
- Contas antigas não recebem recibos por backfill nem são impedidas de entrar por falta de verificação. Flag desligada/ausente não consulta estruturas novas no perfil mobile. Indisponibilidade do fornecedor é explícita.

## 5. Migration, schema e permissões

A migration pendente `20261129000000_identity_access` agora prepara três tabelas: IdentityChallenge, ContactVerification e RecoveryOutbox. Não foi criada outra migration histórica nem modificada qualquer das sete já existentes.

- Dezoito modelos Prisma: quinze históricos intactos e três adicionais. Tipos, nullability, defaults, PKs, seis índices novos e duas FKs NoAction são comparados estaticamente com SQL. Outbox não possui FK User para permitir gravação idêntica sem lookup de conta.
- CHECKs de finalidade, hash, datas, tentativas e estados; outbox exige lease coerente, exclusão entre conclusão/falha e ciphertext ausente em estado terminal. Colunas novas não foram adicionadas a User, preservando selects antigos antes da migration com flag desligada.
- SET XACT_ABORT ON, TRY/CATCH e rollback. Trigger via sys.sp_executesql em lote de compilação separado, dentro da transação, sem GO. Mantido o cuidado contra SQL 207.
- Guards de banco OminiDB/porta SQL local 15433 nos artefatos; o runner continua exigindo explicitamente 127.0.0.1:15433 e omini_migrator. Nenhum fallback para 1433. O guard SQL por si só não distingue IP/instância: a conferência externa do destino continua obrigatória.
- Reexecução SQL não é silenciosamente idempotente: objetos existentes provocam erro antes de qualquer criação. Prisma controla aplicação única pelo histórico. Em falha, conferir rollback e histórico mediante autorização; não marcar artificialmente applied, resetar ou recriar dados.
- Runtime omini_app recebe SELECT/INSERT nas três tabelas, UPDATE somente de estado, lease/ciphertext e recibos, mais passwordHash/revokedAt/updatedAt nas estruturas Auth já existentes. Não há GRANT de DELETE, ALTER, CONTROL, db_owner ou db_datawriter. Concessões herdadas precisam de inspeção nativa.
- Provas/reset usam lock User e Serializable com retries P2034 limitados; claim da outbox usa CAS e release por leaseToken. Não há IO externo dentro de transação SQL. Claim e reset não mantêm locks nas duas estruturas enquanto aguardam fornecedor.

**Pendente de prova nativa:** compilação T-SQL, collation, plano/locks e deadlocks reais, comportamento de RCSI, rollback após erro, ownership chaining do trigger, mínimo de permissões e integridade dos dados/histórico após aplicação. Prisma validate e testes estáticos não executam nem compilam SQL Server.

## 6. Verificações executadas

Resultados finais e inventário estão também no relatório de implementação. Testes API/mobile desta auditoria usam mocks/ORM simulado e HTTP loopback, nunca SQL ou fornecedor real.

| Comando                                  | Resultado                                            |
| ---------------------------------------- | ---------------------------------------------------- |
| npm test -w @omini/api                   | 327 aprovados, zero falhas, ignorados ou cancelados. |
| npm test -w @omini/mobile                | 242 aprovados em 24 suítes; zero falhas.             |
| npm run typecheck                        | API, mobile e shared aprovados.                      |
| npm run lint                             | Aprovado.                                            |
| npm run build:api                        | Aprovado.                                            |
| npm run prisma:generate -w @omini/api    | Gerador JS oficial aprovado, sem conexão.            |
| npm run prisma:validate -w @omini/api    | Schema com dezoito modelos aprovado.                 |
| npm run check:migrations -w @omini/api   | Aprovado, exclusivamente estático.                   |
| npm run check:routes                     | 42 rotas verificadas.                                |
| npm run check:mobile-runtime             | 2.8-mobile-r1; fingerprint 0802c8b322e8c594.         |
| npm run check:secrets e git diff --check | Aprovados.                                           |

Bundles Hermes iOS e Android foram regenerados offline para a versão auditada, com URL pública de exemplo e sem leitura de .env ou chamada à API. Os dez testes direcionados de recuperação foram repetidos após a correção de tipagem e também passaram.

A primeira bateria revelou que uma mutação da constraint escapava ao assert genérico; o validador foi fortalecido e os seis testes estáticos/ORM direcionados passaram. Uma tentativa inicial de executar o novo teste usou cwd incorreto e foi repetida no diretório correto. O typecheck final identificou um parâmetro implicitamente any no novo teste de logs; ele recebeu o tipo IdentityMessage antes da reexecução. Não houve exclusão, skip ou enfraquecimento para ocultar falhas. A validação online de dependências Expo foi bloqueada pela rede na implementação anterior; dependências/lockfile seguem inalterados nesta auditoria. Não há CI remoto novo, pois nada foi publicado.

## 7. Riscos residuais e fornecedor

- Não há entrega garantida se SQL/relay ficarem indisponíveis além de quinze minutos/cinco tentativas. O pedido aceito não se perde por restart normal do processo, mas depende da durabilidade/backup SQL e retomada do worker. Testes simulam reinício; não comprovam recuperação de desastre real.
- Relay precisa de configuração aprovada, TLS e contrato de idempotência; aceite não prova entrega final. SMS depende de fornecedor, custos, cobertura, quotas e autorização de destinatários. Nenhum envio foi contratado ou realizado.
- Rate limiting por IP permanece local ao processo; uma implantação com múltiplas réplicas precisa de limitador distribuído e quotas globais de fornecedor. Há limites persistentes de prova/destinatário e capacidade da outbox, sem pretensão de antifraude comercial completo.
- Chave forte e rotação precisam de runbook: rotação invalida provas/recibos e impede decifrar jobs pendentes; drenar ou encerrar esses jobs antes. Nenhum segredo deve estar em EXPO_PUBLIC, logs ou Git.
- Ciphertext é limpo quando o worker processa a conclusão/esgotamento/expiração. Sem worker ativo não há TTL físico automático no SQL; a limpeza ocorre na retomada. Por isso, metadados/HMACs e desafios consumidos permanecem: definir retenção/LGPD antes de produção. Monitorar contadores sem destino, token ou IDs de usuário. O erro fixo registrado não deve ser interpretado como entrega confirmada.
- URLs de relay são configuração administrativa, não entrada do usuário; validar DNS/destino aprovado e egress na implantação. A checagem sintática não é uma política completa de SSRF/DNS.

## 8. Homologação futura: SQL Server isolado

Somente após aprovação separada, exclusivamente 127.0.0.1:15433/OminiDB:

1. Confirmar branch/revisão, runtime omini_app, migrador omini_migrator, isolamento real de instância/porta e backup recuperável. Registrar contagens/hashes das tabelas e sete migrations, sem expor credenciais.
2. Manter identidade e transportes desligados; revisar checksum da migration pendente revisada antes da primeira aplicação. Não executar comandos da porta principal nem copiar seu ambiente.
3. Aplicar a migration e as permissões revisadas somente com autorização. Validar objetos, índices/CHECKs/FKs/trigger, ausência de verificações inventadas e preservação dos dados de negócio.
4. Ensaiar CAS/leases, restart após persistência e após envio, disputa entre dois processos, timeout, cinco tentativas, expiração e exclusão do ciphertext. Provar que reset cancela jobs, revoga sessões e não deixa credencial antiga ativa sob corrida com login/refresh.
5. Testar mudança de contato A→B→A, prova de outro ator/finalidade, zero acesso privado com conta desativada, rollback e permissões reais. Conferir que rotas/cadastros antigos funcionam com flag desligada antes/depois da migration.
6. Configurar somente relay e destinatários de teste autorizados; ativar identidade em HTTP 3001/SQL 15433. Não declarar rollback apenas revertendo flag: tabelas e trigger continuam presentes, embora identidade possa ser desabilitada com transportes disabled. Preferir correção aditiva; não remover estruturas ou registros após uso.

## 9. Aparelhos

No iPhone e Samsung, usar API LAN do Windows na porta 3001 e revisão 2.8-mobile-r1. Validar Cliente/Prestador/Ambos, telefone e consentimento separados; entrada com serviços ativos/pausados, alternância manual e deep links; remember-me ligado/desligado com kill real; logout offline e troca A→B→A; recuperação com API reiniciada e falha de rede; reset derrubando sessões em outro aparelho; verificação e alteração de contato; acessibilidade/teclado/carregamento/erros. Regressão de catálogo, contratação, cancelamento e avaliações de catorze dias. Nenhum aparelho foi testado nesta execução.

## 10. Recomendação

**Apto para iniciar homologação controlada, após aprovação do responsável para os artefatos revisados e para cada operação real.** A regressão local passou e os problemas identificados foram corrigidos. Não está homologado nem apto para produção: SQL Server nativo, relay e dispositivos ainda precisam dos ensaios acima. Nenhuma aprovação é presumida por tempo decorrido ou por testes com mocks.

Nenhuma conexão/operação SQL, migration, GRANT, seed, alteração de ambiente local, commit, push ou merge foi executada. Porta 1433 não foi acessada. A Fase 2.9 não foi iniciada.

## Arquivos desta revisão

27 arquivos alterados/criados nesta auditoria; 70 na entrega acumulada da Fase 2.8. O inventário completo está no relatório de implementação.

| Caminho                                                                   | Finalidade                                                                                         |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `apps/api/prisma/migrations/20261129000000_identity_access/migration.sql` | Preparar três tabelas, índices, constraints e trigger, restritos à porta 15433.                    |
| `apps/api/prisma/schema.prisma`                                           | Adicionar modelos de prova/recibo e relações, preservando provider sqlserver.                      |
| `apps/api/scripts/identity-migration-validation.ts`                       | Verificar aditividade, invariantes históricos, trigger, isolamento e permissões.                   |
| `apps/api/src/auth/auth.module.ts`                                        | Conectar controller, domínio, repositório Prisma, fila e adapter real.                             |
| `apps/api/src/auth/identity-recovery.queue.ts`                            | Persistir destinatário cifrado antes de 202 e executar worker com retomada, leases e retentativas. |
| `apps/api/src/auth/identity-recovery.repository.ts`                       | Implementar outbox Prisma, UTC SQL, limite global, CAS de lease e finalização por proprietário.    |
| `apps/api/src/auth/identity.controller.ts`                                | Expor rotas reais de recuperação e verificação com guards, no-store e Swagger.                     |
| `apps/api/src/auth/identity.delivery.ts`                                  | HTTPS com ACK positivo, TTL restante e Idempotency-Key estável para recuperação.                   |
| `apps/api/src/auth/identity.repository.ts`                                | Definir contratos de conta, prova, consumo e recibos.                                              |
| `apps/api/src/auth/identity.service.ts`                                   | Orquestrar provas HMAC, recuperação neutra, reset e verificação válida.                            |
| `apps/api/src/auth/prisma-identity.repository.ts`                         | Provas transacionais, reuso idempotente de prova e cancelamento atômico dos jobs no reset.         |
| `apps/api/test/identity-http.test.ts`                                     | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/identity-prisma.test.ts`                                   | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/identity-recovery-prisma.test.ts`                          | Exercitar os repositórios reais com ORM simulado: UTC, capacidade, CAS e reuso seguro de prova.    |
| `apps/api/test/identity-recovery.test.ts`                                 | Regressão de restart, rede/ACK, leases, cifra, logs, prazo, capacidade, reset e shutdown.          |
| `apps/api/test/identity-sql.test.ts`                                      | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/identity.test.ts`                                          | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/persistence.test.ts`                                       | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/support/identity-fixture.ts`                               | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/support/memory-identity.repository.ts`                     | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/support/memory-recovery.repository.ts`                     | Simular persistência e relógio compartilhados entre workers, exclusivamente nos testes.            |
| `apps/mobile/src/components/Profile.tsx`                                  | Exibir estado privado de verificação e recarregar após alteração do contato.                       |
| `apps/mobile/src/contact/api.ts`                                          | Isolar operações por conta e geração, inclusive login repetido da mesma conta.                     |
| `apps/mobile/test/phase28-contact-isolation.test.ts`                      | Três regressões de instância antiga e operações enfileiradas após logout/login.                    |
| `docs/fase-2-8-auditoria-final.md`                                        | Registrar achados por criticidade, correções, riscos e recomendação de homologação.                |
| `docs/fase-2-8-cadastro-recuperacao-verificacao.md`                       | Consolidar decisões, resultados, limitações e roteiro de homologação.                              |
| `docs/sql/identity-runtime-permissions.sql`                               | Preparar concessões mínimas específicas, nunca executadas nesta entrega.                           |
