# Omini — Fase 2.8: preparação da homologação controlada

## 1. Diagnóstico e limites desta entrega

Branch: `feature/fase-2-8-cadastro-recuperacao-verificacao`. Base/HEAD da preparação: `90cb4b1ad62a4b66411b1b86b8eb56373113ad50` da Fase 2.6. Os **70 arquivos da implementação auditada foram congelados por hash e preservados**, inclusive os novos/untracked. Esta etapa acrescenta sete artefatos, totalizando 77 arquivos a publicar; não muda regras, dependências ou migration. Não incorpora push remoto nem prazo de avaliações de sete dias. Reputação continua protegida por catorze dias.

**Nenhuma conexão SQL ou operação SQL, migration, GRANT, seed, backup, restauração, envio externo, alteração de .env real, geração/rotação de chave ou credencial de ambiente, commit, push ou merge foi realizada nesta preparação.** Os blocos que acessam banco ou iniciam a API abaixo são procedimentos FUTUROS, sujeitos a autorização separada. Não executar este documento como script. A porta 1433 e o banco principal são proibidos.

Esta preparação não homologa a fase. Código local íntegro não substitui compilação T-SQL, backup restaurável, ensaio de permissões, entrega real nem aparelho físico.

## 2. Inventário e integridade

| Artefato                                           | Função                                                                                                                                                                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/releases/fase-2-8-manifest.json`             | Hashes SHA-256 dos 70 arquivos auditados, seis arquivos de preparação, sete migrations históricas e arquivos protegidos da base. O manifesto não contém seu próprio hash; seu diff também precisa de revisão humana. |
| `scripts/test-phase28-release.mjs`                 | Oito testes offline do gate: arquivo ausente, mutações, branch, extra e CRLF; usam cópia temporária e Git simulado, sem tocar o checkout.                                                                            |
| `scripts/check-phase28-release.mjs`                | Gate offline: branch, ancestralidade da base, inventário completo, hashes, providers, migrations históricas e ausência de arquivos de outras fases. Não carrega .env, Prisma ou cliente de rede.                     |
| `docs/sql/identity-homologation-preflight.sql`     | Consulta futura somente leitura: destino, histórico/checagens, ausência dos objetos novos e baseline das quinze tabelas anteriores.                                                                                  |
| `docs/sql/identity-homologation-postflight.sql`    | Consulta futura somente leitura, imediatamente após deploy e antes de iniciar API: estrutura, histórico/checksum, trigger e baseline anterior.                                                                       |
| `docs/sql/identity-homologation-runtime-check.sql` | Consulta futura somente leitura como omini_app: permissões efetivas requeridas e proibidas, inclusive herança.                                                                                                       |
| Este documento                                     | Runbook Windows, variáveis, gates, evidências e checklists de SQL/aparelhos/recuperação.                                                                                                                             |

A lista dos 70 arquivos e suas finalidades continua em [Implementação](fase-2-8-cadastro-recuperacao-verificacao.md); os achados corrigidos estão em [Auditoria](fase-2-8-auditoria-final.md). Não editar esses 70 arquivos para contornar este manifesto. Se a revisão exigir uma mudança, atualizar a implementação/testes e revisar um novo manifesto de forma explícita.

O manifesto usa SHA-256 do texto UTF-8 normalizado para LF, permitindo checkout Windows CRLF. Para histórico Prisma são registrados também hashes CRLF; divergência além de line endings exige investigação. A migration pendente deve manter exatamente o conteúdo revisado. O gate é proteção contra erro operacional, não assinatura contra alguém que possa editar simultaneamente código, gate e manifesto.

Comandos locais SEM BANCO, na raiz:

```powershell
Set-Location C:\projetos\omini
git branch --show-current
git rev-parse HEAD
git status --short
git diff --stat
git diff --check
node scripts/check-phase28-release.mjs
node --test scripts/test-phase28-release.mjs
npm.cmd run check:secrets
npm.cmd run check:migrations -w @omini/api
```

Antes da publicação também revisar `git diff` e cada arquivo untracked: `git diff` sozinho não os mostra. `git diff --cached --check` será executado depois da preparação explícita dos commits autorizados, não nesta etapa.

## 3. Revisão SQL e correspondência com o código

A migration **`20261129000000_identity_access`**, oitava no diretório, prepara:

| Estrutura           | Colunas e tipos                                                                                                                                                                                                                      | Integridade/acesso                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IdentityChallenge   | id/userId UNIQUEIDENTIFIER; purpose NVARCHAR(24); recipientHash/secretHash CHAR(64); createdAt/expiresAt/consumedAt DATETIME2; attempts INT; deliveryState NVARCHAR(8). consumedAt é nullable.                                       | PK id; FK User.id sem cascatas; quatro índices; cinco CHECKs. IDs, propósitos, HMACs e datas de emissão não recebem UPDATE do runtime.                      |
| ContactVerification | userId UNIQUEIDENTIFIER; purpose NVARCHAR(24); recipientHash CHAR(64); verifiedAt/invalidatedAt DATETIME2. invalidatedAt nullable.                                                                                                   | PK composta userId/purpose; FK User.id sem cascatas; três CHECKs. Apenas estado/recibo mutável. Nenhum backfill de verificação.                             |
| RecoveryOutbox      | id/leaseToken UNIQUEIDENTIFIER; payload NVARCHAR(1536); recipientHash CHAR(64); createdAt/expiresAt/availableAt/leaseUntil/completedAt/failedAt DATETIME2; attempts INT. payload, leaseToken, leaseUntil e datas terminais nullable. | PK id; dois índices; cinco CHECKs para tentativas/datas/lease/estado terminal/hash. Sem FK User, para gravar o mesmo formato antes de lookup de existência. |

Total: **26 colunas, três PKs, seis índices secundários, duas FKs NoAction, treze CHECKs e oito defaults**, além de um trigger AFTER UPDATE em User. Tipos, nullability, defaults, PKs, índices e FKs do schema são comparados pelo checker estático existente. Prisma permanece `sqlserver`; migration lock permanece `mssql`.

O trigger User_InvalidateIdentity é compilado por sys.sp_executesql após criar as tabelas, na mesma transação, sem GO. Invalida recibos e provas ao mudar e-mail/telefone, inclusive A→B→A; desativar conta consome provas pendentes. Não reescreve solicitações, eventos, avaliações ou telefone/e-mail do usuário. As sete migrations anteriores permanecem byte a byte intactas.

SET XACT_ABORT/TRY-CATCH/rollback protegem a aplicação. Reexecutar SQL manualmente não é uma operação idempotente silenciosa: objetos preexistentes causam erro antes da criação. Prisma controla aplicação única. Não aplicar o arquivo manualmente e depois marcar applied para aparentar sucesso.

PrismaIdentityRepository usa UTC SQL, lock User UPDLOCK/HOLDLOCK e Serializable com retries P2034 limitados. Consumo, senha Argon2id, revogação de todas as sessões/provas e cancelamento dos jobs do destinatário são atômicos. Login confere o hash validado por CAS. A outbox usa aquisição condicional de lease e finalização por leaseToken; não há envio externo dentro da transação. Testes de ORM não comprovam deadlocks/locks reais.

`identity-runtime-permissions.sql` acrescenta SELECT/INSERT nas três tabelas; UPDATE somente nas colunas de estado/cifra/lease/recibo; passwordHash e revokedAt nas estruturas Auth, incluindo seus updatedAt automáticos do Prisma. Não concede DELETE, ALTER, CONTROL ou roles administrativas. Concessões herdadas precisam ser conferidas: GRANT específico não retira permissão ampla anterior. O migrador precisa de DDL/ALTER User para o trigger; o runtime não deve recebê-lo.

Os scripts de leitura verificam o endpoint de loopback/porta/banco. Preflight exige sete migrations aplicadas e sem tentativa pendente da oitava; postflight exige oito aplicadas e checksum da oitava correspondente ao arquivo. Checagens de checksum não substituem inspeção de drift nativo. Pós-deploy confere os 26 campos, chaves de índices/FKs e hash UTF-16 da definição do trigger; exige comparação humana de PKs, oito defaults e treze CHECKs exibidos. Uma divergência deve bloquear a ativação, nunca ser ignorada como "provavelmente equivalente".

## 4. Pré-requisitos e autorizações

- [ ] Responsável aprovou código, manifesto, migration e permissões revisados.
- [ ] Responsável autorizou separadamente publicação, conexões de diagnóstico e, depois, backup/migration/GRANTs/ensaios. Nada é autorizado por este documento sozinho.
- [ ] Checkout Windows limpo e sincronizado com o commit que será publicado; gate offline aprovado.
- [ ] Node suportado e npm disponíveis; `npm.cmd` no PowerShell evita o bloqueio de npm.ps1. Não afrouxar ExecutionPolicy global.
- [ ] Ferramentas Prisma instaladas pelo lockfile; SQL Server OMINI_TEST identificado como 127.0.0.1:15433/OminiDB. Não usar alias ou conexão padrão do SSMS.
- [ ] Instância/serviço/porta confirmados pelo DBA; nenhum processo aponta para o banco principal. Migrador omini_migrator e runtime omini_app separados.
- [ ] API/workers e todos os demais escritores do banco de testes parados para baseline/backup/deploy/pós-checks.
- [ ] Backup pré-deploy com CHECKSUM, cópia recuperável e prova de restauração disponível. VERIFYONLY sozinho não é prova de restauração completa.
- [ ] Arquivo de ambiente exclusivo e chaves persistentes sob ACL/secret manager; relays e destinatários de teste aprovados quando utilizados.
- [ ] Evidências privadas fora do Git; nenhum token, senha, contato ou saída bruta de fornecedor nos tickets públicos.

## 5. Variáveis e chaves, sem valores reais

| Grupo           | Variável                                  | Obrigatoriedade/regra                                                                                                                                                                                                                  |
| --------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API             | NODE_ENV                                  | `test` no launcher isolado abaixo: impede leitura automática do .env principal. Continua usando providers reais, sem mocks. Não usar production para ativar identidade nesta fase.                                                     |
| API             | PORT                                      | `3001`.                                                                                                                                                                                                                                |
| API             | CORS_ORIGINS                              | Lista explícita de origens HTTP/HTTPS aprovadas; não é URL do banco. Native mobile não depende de CORS de navegador.                                                                                                                   |
| Flags           | PERSISTENCE_ENABLED                       | false permite somente fluxos sem banco; true para homologar autenticação/persistência real.                                                                                                                                            |
| Flags           | AUTH_ENABLED                              | true exige persistência e JWT configurado; false mantém privados indisponíveis.                                                                                                                                                        |
| Flags           | REVIEWS_V2_ENABLED                        | **true na homologação integrada**, preservando a política de catorze dias. A migration anterior tem trigger que bloqueia inserção no legado; desligar esta flag não restaura esse sistema.                                             |
| Flags           | IDENTITY_ENABLED                          | false durante deploy; true só após migration/permissões. Exige target estrito, API 3001, ambiente não produção e chave própria.                                                                                                        |
| Flags           | DB_DIAGNOSTICS_ENABLED                    | false; diagnóstico fora da interface normal.                                                                                                                                                                                           |
| Banco runtime   | DATABASE_URL                              | Apenas 127.0.0.1:15433, OminiDB, omini_app, encrypt=true. Senha privada. Nunca reutilizar a URL do migrador.                                                                                                                           |
| Banco migration | MIGRATION_DATABASE_URL                    | Somente em apps/api/.env.migrations, target 127.0.0.1:15433/OminiDB, omini_migrator. Runner status/deploy não tem fallback para DATABASE_URL.                                                                                          |
| Chaves          | JWT_ACCESS_SECRET                         | Preservar a chave autorizada de testes; pelo menos 48 bytes e armazenamento privado. Não rotacionar casualmente durante implantação.                                                                                                   |
| Chaves          | IDENTITY_CHALLENGE_SECRET                 | Independente do JWT; pelo menos 48 bytes. Recomenda-se gerar **64 bytes aleatórios criptográficos**, codificados em base64, em secret manager/ferramenta local aprovada, somente após autorização. Não derivar de senha, UUID ou nome. |
| E-mail          | IDENTITY_EMAIL_TRANSPORT                  | disabled ou https; disabled não simula envio.                                                                                                                                                                                          |
| E-mail          | IDENTITY_EMAIL_URL / IDENTITY_EMAIL_TOKEN | Obrigatórios só para https: endpoint aprovado, HTTPS sem userinfo/query/fragmento; token privado com pelo menos 32 caracteres.                                                                                                         |
| SMS             | IDENTITY_SMS_TRANSPORT                    | disabled ou https; SMS pode permanecer desligado no piloto.                                                                                                                                                                            |
| SMS             | IDENTITY_SMS_URL / IDENTITY_SMS_TOKEN     | Mesmas regras; requer fornecedor, cobertura, quotas/custos e destinatários autorizados.                                                                                                                                                |
| Mobile público  | EXPO_PUBLIC_API_URL                       | `http://<IPv4-LAN-do-Windows>:3001/api` em desenvolvimento físico; nunca localhost no celular. HTTPS fora do desenvolvimento. Nunca incluir credencial.                                                                                |

Se persistência/autenticação estiverem desligadas, API/health/demo podem iniciar sem chave ou conexão, mas isso não homologa os fluxos privados. Para ensaiar a Fase 2.6 existente após deploy, manter AUTH/PERSISTENCE/REVIEWS_V2=true e IDENTITY=false com transportes disabled. Para ensaiar indisponibilidade de identidade sem fornecedor, ligar IDENTITY com a chave e manter transportes disabled. E-mail/SMS positivos exigem transporte real aprovado.

`serverName: localhost` já é aplicado pela factory TLS exclusivamente ao endereço de testes, preservando TCP 127.0.0.1:15433. Não acrescentar serverName à URL Prisma (o parser não aceita esse parâmetro). encrypt=true é obrigatório. trustServerCertificate=true e sqlcmd -C são exceções explícitas para o certificado local de testes; não instruem alteração no SQL Server nem produção.

### Ciclo de vida da chave da outbox

A implementação deriva uma chave AES-256-GCM por HKDF e usa IV aleatório/AAD do job. Só o destinatário fica cifrado; token de entrega é derivado em memória por HMAC e a prova persiste somente hash. A mesma IDENTITY_CHALLENGE_SECRET deve ser reidratada, byte a byte, após reinício e em todos os workers. Gerar uma chave nova a cada boot quebra a retomada.

Guardar a chave em secret manager ou arquivo exclusivo cifrado/ACL restrita ao operador/serviço autorizado. Backup do banco **não contém a chave**: guardar backup separado e recuperável da chave e mapear qual versão foi usada, sem publicar seu valor. Não há keyring/fallback implementado. Rotação sem planejamento torna jobs pendentes indecifráveis, invalida provas e faz recibos anteriores deixarem de corresponder ao HMAC atual. Antes de rotacionar: parar novos pedidos, drenar/encerrar jobs de maneira autorizada, planejar reverificação e recuperação, preservar evidências/chave anterior em guarda restrita. A rotação não altera avaliações/contratações históricas. Não usar `auth:key` para identidade: esse script grava apps/api/.env e não deve ser usado sobre o ambiente principal.

Nenhum segredo foi gerado ou substituído nesta etapa. Não imprimir arquivos de ambiente nem executar `Get-ChildItem Env:` para coletar evidência.

## 6. Procedimento futuro de homologação SQL — NÃO EXECUTADO

### A. Revisão local e preparação isolada

Após publicação autorizada, atualizar o checkout Windows somente com working tree limpa. Confirmar branch, commit recebido e gate offline; preservar o checkout anterior para eventual retorno de binário. Executar qualidade antes de qualquer banco. Não utilizar main nem force pull/reset para descartar trabalho.

Criar/configurar **futuramente e mediante autorização** apps/api/.env.homologacao e apps/api/.env.migrations como arquivos separados, ignorados e protegidos. Não copiar nem sobrescrever .env principal. Não passar senha em -P ou na linha de comando. Manter diagnóstico/identidade/transportes desligados no começo; configurar o target de testes explicitamente. Não iniciar API ainda.

### B. Diagnóstico somente leitura — precisa de autorização de conexão

SQLCMD abaixo é a versão Windows/ODBC, com senha solicitada de forma interativa. Não usar -P. Limpar eventual SQLCMDPASSWORD herdado para evitar credencial implícita. Usar `-E` apenas quando a identidade Windows DBA estiver explicitamente autorizada para esse destino.

```powershell
Set-Location C:\projetos\omini
Remove-Item Env:SQLCMDPASSWORD -ErrorAction SilentlyContinue
sqlcmd -S tcp:127.0.0.1,15433 -d OminiDB -U omini_migrator -N -C -b -i docs\sql\identity-homologation-preflight.sql
if ($LASTEXITCODE -ne 0) { throw "Preflight SQL reprovado. Não prosseguir." }
```

Guardar resultados de histórico/baseline em local privado aprovado fora do repositório. Conferir servidor/instância retornados com o DBA; o IP/porta é necessário, mas não prova por si só a identidade operacional da instância. O script não lê `_prisma_migrations.logs` nem dados pessoais; contagens e checksum_hint são indicadores. Colisões são possíveis: checksum_hint não é hash criptográfico nem comprovação integral de igualdade. Backup restaurável e análise de drift/dados continuam necessários.

Inventário local deve ter as sete migrations históricas e somente `20261129000000_identity_access` pendente. Qualquer tentativa falha/incompleta ou outro nome pendente bloqueia deploy. Preflight é específico para a primeira aplicação: se a oitava já tiver tentativa registrada, parar e revisar; não apagar histórico ou tentar de novo às cegas.

Status Prisma também conecta e só pode ser executado nessa etapa FUTURA autorizada:

```powershell
Push-Location C:\projetos\omini\apps\api
try {
  Remove-Item Env:DATABASE_URL,Env:MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
  npm.cmd run db:migrate:status
  $ominiStatusExit = $LASTEXITCODE
} finally { Pop-Location }
```

Exit 1 não é automaticamente falha de conexão: pode indicar pending. O runner distingue pending/credenciais/permissão/engine/histórico com mensagens sanitizadas e suprime saída bruta; confirmar o estado pelo preflight e inventário. Não prosseguir se diagnóstico for desconhecido ou contraditório. Deploy aplica **todas** as pendentes: só autorizar quando a única for a oitava revisada.

### C. Backup e prova de recuperação — autorização DBA separada

Manter API/workers parados. Confirmar diretório local da **máquina SQL Server**, fora do Git, ACL e escrita da conta do serviço SQL. O exemplo gera somente um nome de arquivo, não credencial. `-E` exige DBA Windows autorizado; não conceder backup/restore ao runtime para contornar erro.

```powershell
$ominiBackupDir = 'D:\OminiBackups\OMINI_TEST'
$ominiBackupFile = Join-Path $ominiBackupDir ('OminiDB_pre_fase28_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.bak')
if (-not (Test-Path $ominiBackupDir)) { throw 'DBA deve preparar o diretório e suas ACLs.' }
if (Test-Path $ominiBackupFile) { throw 'Escolha arquivo novo; não sobrescrever backup.' }
$ominiBackupSql = @'
IF DB_NAME() <> N'OminiDB' THROW 50700, 'Wrong database.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50701, 'Wrong port.', 1;
IF COALESCE(CONVERT(NVARCHAR(48),CONNECTIONPROPERTY('local_net_address')),N'') <> N'127.0.0.1' THROW 50702, 'Wrong address.', 1;
BACKUP DATABASE [OminiDB] TO DISK=N'__BACKUP__' WITH COPY_ONLY,CHECKSUM;
RESTORE HEADERONLY FROM DISK=N'__BACKUP__';
RESTORE FILELISTONLY FROM DISK=N'__BACKUP__';
RESTORE VERIFYONLY FROM DISK=N'__BACKUP__' WITH CHECKSUM;
'@
$ominiBackupSql = $ominiBackupSql.Replace('__BACKUP__', $ominiBackupFile.Replace("'", "''"))
$ominiBackupSql | sqlcmd -S tcp:127.0.0.1,15433 -d OminiDB -E -N -C -b
if ($LASTEXITCODE -ne 0) { throw 'Backup/verificação reprovados. Não migrar.' }
Get-FileHash -Algorithm SHA256 -LiteralPath $ominiBackupFile
```

Registrar localização, hash, versão SQL, backup set, arquivos lógicos, acesso/ACL, espaço e disponibilidade de certificados/chaves se houver TDE/criptografia. **VERIFYONLY não restaura, não testa a aplicação e não comprova sozinho recuperabilidade.** Exigir relatório DBA de ensaio de restauração em ambiente descartável isolado previamente aprovado, ou prova recente equivalente da cadeia/certificados e deste procedimento. Não há autorização implícita para criar outro banco/usar outra instância; solicitar escopo separado para esse ensaio. Se não houver prova suficiente de restauração, bloquear a migration. Nenhum comando RESTORE DATABASE/REPLACE ou exclusão automática é fornecido.

### D. Deploy da única migration pendente — autorização expressa posterior

Revalidar manifesto, backup, destino e preflight; API parada. A autorização deve citar oitava migration, checksum, 127.0.0.1:15433/OminiDB e usuário migrador. Não usar CLI direta com outra URL.

```powershell
Push-Location C:\projetos\omini\apps\api
try {
  Remove-Item Env:DATABASE_URL,Env:MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
  npm.cmd run db:migrate:deploy
  if ($LASTEXITCODE -ne 0) { throw 'Deploy falhou. Manter API parada e investigar.' }
} finally { Pop-Location }
```

Não executar reset, db push, seed ou edição de histórico. Não marcar applied para migration que não executou.

### E. Pós-deploy e permissões — antes de iniciar API

```powershell
Set-Location C:\projetos\omini
sqlcmd -S tcp:127.0.0.1,15433 -d OminiDB -U omini_migrator -N -C -b -i docs\sql\identity-homologation-postflight.sql
if ($LASTEXITCODE -ne 0) { throw 'Pós-verificação reprovada. Não ativar API.' }
# Somente após revisão e autorização DBA específica para os GRANTs:
sqlcmd -S tcp:127.0.0.1,15433 -d OminiDB -E -N -C -b -i docs\sql\identity-runtime-permissions.sql
if ($LASTEXITCODE -ne 0) { throw 'Permissões não aplicadas. Não ativar identidade.' }
sqlcmd -S tcp:127.0.0.1,15433 -d OminiDB -U omini_app -N -C -b -i docs\sql\identity-homologation-runtime-check.sql
if ($LASTEXITCODE -ne 0) { throw 'Permissões efetivas reprovadas. Não ativar identidade.' }
```

O postflight exige as três tabelas vazias imediatamente após deploy; não reutilizá-lo depois de testes funcionais. Comparar baseline das quinze tabelas, definições, constraints confiáveis, PKs/defaults e metadados. Qualquer alteração inesperada exige investigação: testes funcionais legítimos depois alteram contas/sessões/solicitações, então preservar a evidência pré-ativação separadamente. Nunca consultar hashes de senha, payloads, códigos ou refresh tokens para fazer essa comparação.

## 7. API isolada e validação dos endpoints — FUTURO autorizado

Revisar/buildar a API antes. O launcher abaixo lê **somente** .env.homologacao, valida destino e flags antes de carregar main, não herda DATABASE_URL ou NODE_OPTIONS e força a configuração explícita NODE_ENV=test, que desliga o fallback dotenv do Nest. Ele usa os providers Prisma/HTTPS reais; não há override/mock. Não colar senhas nesse bloco. Não usar `npm run dev:api` com o .env principal aberto durante este ensaio.

```powershell
Set-Location C:\projetos\omini\apps\api
@'
const fs = require('node:fs');
const {spawnSync} = require('node:child_process');
try {
  const vars = require('dotenv').parse(fs.readFileSync('.env.homologacao'));
  const allowed = new Set(['NODE_ENV','PORT','CORS_ORIGINS','PERSISTENCE_ENABLED','AUTH_ENABLED','REVIEWS_V2_ENABLED','DB_DIAGNOSTICS_ENABLED','DATABASE_URL','JWT_ACCESS_SECRET','IDENTITY_ENABLED','IDENTITY_CHALLENGE_SECRET','IDENTITY_EMAIL_TRANSPORT','IDENTITY_EMAIL_URL','IDENTITY_EMAIL_TOKEN','IDENTITY_SMS_TRANSPORT','IDENTITY_SMS_URL','IDENTITY_SMS_TOKEN']);
  if (Object.keys(vars).some(k => !allowed.has(k))) throw Error();
  if (vars.NODE_ENV !== 'test' || vars.PORT !== '3001' || vars.PERSISTENCE_ENABLED !== 'true' || vars.AUTH_ENABLED !== 'true' || vars.REVIEWS_V2_ENABLED !== 'true' || vars.DB_DIAGNOSTICS_ENABLED !== 'false') throw Error();
  const target = require('./dist/persistence/sqlserver-url').parseSqlServerUrl(vars.DATABASE_URL || '');
  if (target.server !== '127.0.0.1' || target.port !== 15433 || target.database !== 'OminiDB' || target.user !== 'omini_app') throw Error();
  require('./dist/config').validateEnvironment(vars);
  const env = {};
  for (const name of ['SystemRoot','WINDIR','PATH','Path','PATHEXT','TEMP','TMP','ComSpec']) if (process.env[name]) env[name] = process.env[name];
  Object.assign(env, vars);
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'dist/main.js'], {env, stdio:'inherit'});
  if (child.error || child.signal || child.status !== 0) process.exitCode = 1;
} catch {
  console.error('Configuracao isolada rejeitada. Conferir localmente o arquivo, build e destino; valores suprimidos.');
  process.exitCode = 1;
}
'@ | node
```

O launcher usa `node --import tsx` com o loader já instalado, pois @omini/shared exporta TypeScript com imports sem extensão. Nesta máquina, require direto sem loader falhou com ERR_MODULE_NOT_FOUND; o carregamento offline com tsx passou. Não usar o `npm start` atual (node puro) como procedimento validado desta homologação. Nenhum pacote ou fonte foi alterado para isso; o binário continua compilado e o loader resolve a dependência compartilhada.

Primeiro iniciar com IDENTITY=false e ambos os transportes disabled; validar `/api/health`, Swagger `/docs` e autenticação/contratação/avaliações existentes. Health é liveness, não prova conexão SQL; testar operações reais autorizadas para isso. Depois, com grants/estrutura confirmados, chave persistente e janela autorizada, ligar identidade em .env.homologacao e reiniciar pelo mesmo launcher. A API deve continuar em 3001 e conectar somente a 15433. Nunca executar launcher nesta preparação em nuvem.

Endpoints a exercitar por Swagger/app, com contas/destinatários de teste autorizados:

| Endpoint                                                                              | Evidência esperada                                                                                                                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST /api/auth/register                                                               | Cliente/Prestador/Ambos V2 com contato; 202 neutro, inclusive duplicidade; não autentica automaticamente.                                                    |
| POST /api/auth/login; GET /api/auth/me; POST /api/auth/refresh; POST /api/auth/logout | Sessão/rotação/revogação reais, sem imprimir corpo contendo tokens em evidências.                                                                            |
| POST /api/auth/password/forgot                                                        | 202 significa pedido persistido, nunca entrega confirmada. E-mail desconhecido/inativo não revela conta. Sem transporte: indisponibilidade igual para todos. |
| POST /api/auth/password/reset                                                         | Prova válida altera senha e revoga sessões/jobs; antiga senha/tokens falham. Token errado/expirado/consumido não altera nada. Sem auto-login.                |
| GET /api/auth/identity                                                                | JWT necessário; quatro booleanos privados, nenhum código/destinatário arbitrário.                                                                            |
| POST /api/auth/email/verification/request e confirm                                   | Corpo request vazio; confirm com code; só destinatário atual/ator/finalidade corretos e ACK/prova válidos verificam.                                         |
| POST /api/auth/phone/verification/request e confirm                                   | Mesmas garantias; indisponível sem SMS real configurado. WhatsApp declarado não prova verificação.                                                           |

Usar o app/Swagger local para segredos digitados; não preparar exemplos com senha/token em shell history. Ensaiar concorrência com contas descartáveis autorizadas, não registros históricos. Registrar apenas status/código seguro e resultados agregados. Reproduzir restart após persistência e depois do aceite do relay; dois workers; backoff/limites/expiração; reset concorrendo com login/refresh e alteração de contato A→B→A. Confirmar que prova antiga nunca reaparece como válida e que a limpeza da cifra ocorre quando o worker processa a expiração (não há TTL físico automático com a API desligada).

## 8. iPhone e Samsung: checklist por dependência

Registrar aparelho/OS, versão Expo Go, revisão **2.8-mobile-r1**, fingerprint atual e commit publicado. Usar mesma LAN do Windows e IPv4 correto, porta HTTP 3001; SQL nunca é exposto ao celular. Após configuração pública autorizada, reiniciar Expo com `npm.cmd run dev:mobile -- --clear`. Bundles gerados não equivalem a teste físico.

### Sem fornecedor externo (API/banco de testes já autorizados)

- [ ] Cadastro Cliente: telefone normalizado, WhatsApp Sim/Não, consentimento independente e obrigatório para contratar.
- [ ] Prestador exclusivo: telefone obrigatório; não exige consentimento de cliente; nada é automaticamente verificado.
- [ ] Ambos: um usuário/um contato, dois perfis; duplicidade não cria conta extra. Usuários antigos continuam entrando.
- [ ] Prestador cadastra perfil/serviço/área; editar/ativar/desativar permanece funcional.
- [ ] Cliente entra como cliente; prestador exclusivo abre painel/setup; Ambos sem serviço entra como cliente, com serviço ativo ou pausado entra como prestador.
- [ ] Alternância manual persiste durante sessão, inclusive sync; novo login reavalia. Deep link/intenção de contratação tem prioridade autorizada, sem loops/flash.
- [ ] Lembrar-me ligado: matar processo/reabrir restaura e rotaciona. Desligado: matar/reabrir pede login; apenas reload JS não comprova.
- [ ] Logout online revoga; offline sai localmente e mantém somente tombstone de revogação no SecureStore. Reconectar não restaura login; storage failure não aparece como sucesso.
- [ ] Sessão realmente expirada/revogada exige login; testar dois aparelhos e refresh concorrente usando contas autorizadas, sem editar banco para simular.
- [ ] Troca A→B→A não reaproveita formulário/adaptador/contato da geração anterior. Escrita enfileirada durante logout não altera a sessão nova.
- [ ] Sem e-mail/SMS configurados: recuperação/verificação exibem indisponibilidade e não afirmam envio, prova ou verificação.
- [ ] API indisponível, rede oscilante, fontes ampliadas, teclado e telas pequenas: erros/loading/retorno funcionais.
- [ ] Regressão de catálogo, serviços, solicitações, aceite, cancelamento motivado, conclusão, contato autorizado e avaliações protegidas por **14 dias**. Sem push remoto ou alteração das regras existentes.

### Dependem de fornecedor e destinatários reais autorizados

- [ ] Recuperação chega ao inbox certo; conta inexistente/inativa permanece neutra. Testar cooldown/fornecedor temporariamente indisponível sem induzir cobrança não autorizada.
- [ ] Token correto, incorreto, expirado, consumido e reenvio; reset revoga todos os aparelhos e não autentica automaticamente. Senha antiga falha, nova funciona.
- [ ] Verificação de e-mail e SMS: código correto/errado, finalidade/conta errada, cinco tentativas, quinze minutos e troca A→B→A; status só após prova válida.
- [ ] Reboot da API/worker com mesma chave retoma jobs; ACK perdido usa mesma credencial/Idempotency-Key sem renovar validade. Confirmar comportamento real do relay, não apenas contagem de fetch mockado.
- [ ] Desligar/religar transportes de forma coordenada não inventa verificação; não tornar SMS obrigatório no piloto.

Sem fornecedor não há homologação positiva de recuperação/verificação. Mocks comprovam domínio e interface, não entrega. Preencher resultados por aparelho: aprovado/reprovado/não executado, data local, responsável e evidência privada sanitizada.

## 9. Falhas e recuperação segura

| Falha                                   | Ação segura                                                                                                                                                                                                                                                                                                |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Configuração/porta/identidade incorreta | Parar antes de conexão/deploy. Corrigir arquivo exclusivo; nunca usar URL principal como fallback.                                                                                                                                                                                                         |
| Histórico/checksum/objetos inesperados  | Manter API parada. Investigar com DBA e autorização de leitura. Não apagar/editar _prisma_migrations, não resolver artificialmente applied.                                                                                                                                                                |
| Migration falha                         | Conferir rollback nativo, objetos e baseline/histórico por leitura autorizada; preservar tentativa e SQL revisado. Eventual resolve --rolled-back requer autorização e prova de rollback, não é automático.                                                                                                |
| Grant/check de permissão falha          | Corrigir concessão mínima sob autorização DBA, revisar herança; não conceder role ampla ao runtime.                                                                                                                                                                                                        |
| Schema aplicado, app/relay falha        | Desligar IDENTITY e **ambos os transportes disabled**, reiniciar configuração isolada. Isso interrompe identidade; não remove tabelas/trigger nem desfaz dados. Preservar chave e jobs para retomada dentro do prazo. Não desligar REVIEWS_V2 como rollback do sistema antigo.                             |
| Retorno de binário                      | Ensaio prévio obrigatório: API deve continuar compatível com registro V2, schema/trigger/permissões e sessões. App novo com API antiga estrita pode rejeitar registrationVersion; evitar rollback cego.                                                                                                    |
| Dados novos já gravados                 | Priorizar recuperação para frente aditiva; não remover tabelas, proofs, avaliações ou histórico para retornar ao estado anterior.                                                                                                                                                                          |
| Restauração torna-se necessária         | Aprovação expressa com backup/target, interrupção de escritores e reconciliação dos dados criados após o backup. Restauração pode perder esses dados e ressuscitar sessões antigas: exigir invalidação/reconciliação autorizada antes da reabertura. Nunca restaurar automaticamente nem usar o principal. |
| Chave perdida/rotacionada               | Sem a chave original não se recupera a cifra de jobs; não marcar entregas/verificações manualmente. Encerrar/drenar sob revisão, preservar evidências e planejar nova prova/reverificação.                                                                                                                 |

Não há down migration ou rollback destrutivo seguro fornecido. Trigger e novas estruturas sobrevivem a mudança de flag. Backup do banco e recuperação da chave são dependências independentes. Usuários autenticados/contatos alterados e novas sessões após deploy exigem reconciliação, não promessa de rollback funcional integral.

## 10. Resultados desta rodada

Executados novamente nesta preparação, em Node 24.22.1/npm 11.9.0, sem conexão SQL ou fornecedor:

| Verificação                                                                   | Resultado observado                                                                                                                                                                           |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test -w @omini/api`                                                      | **327 aprovados**, zero falhas/ignorados/cancelados.                                                                                                                                          |
| `npm test -w @omini/mobile` — primeira execução concorrente                   | **241 aprovados e um timeout de cinco segundos** no fluxo longo de cadastro/edição/catálogo em marketplace-navigation.test.tsx.                                                               |
| Mesmo comando mobile, repetido isoladamente                                   | **242 aprovados, 24 suítes**, em 42,767 s, sem mudar teste, asserção ou timeout. A causa da intermitência não foi comprovada; carga concorrente é uma hipótese, e deve ser acompanhada no CI. |
| `node --test scripts/test-phase28-release.mjs`                                | **8 aprovados**, com mutações em cópias temporárias, Git simulado e teste de checkout CRLF.                                                                                                   |
| `node scripts/check-phase28-release.mjs`                                      | 70 arquivos auditados preservados + sete artefatos preparados, sete migrations históricas e arquivos-base conferidos.                                                                         |
| `npm run typecheck`, `npm run lint`, `npm run build:api`                      | Aprovados; lint repetido para os novos scripts.                                                                                                                                               |
| `npm run prisma:validate -w @omini/api`                                       | Aprovado: 18 modelos, validação WASM sem SQL.                                                                                                                                                 |
| `npm run check:migrations -w @omini/api`                                      | Aprovado, somente análise estática dos arquivos.                                                                                                                                              |
| `npm run check:routes` / `check:mobile-runtime`                               | 42 rotas, revisão 2.8-mobile-r1, fingerprint 0802c8b322e8c594.                                                                                                                                |
| `npm run check:secrets` / `git diff --check`                                  | Aprovados na entrega final.                                                                                                                                                                   |
| `EXPO_NO_DOTENV=1 CI=1 npm run check:dependencies -w @omini/mobile`           | **Bloqueado**: HTTP Proxy Network Error: Forbidden; exit 1.                                                                                                                                   |
| `EXPO_NO_DOTENV=1 CI=1 npm run doctor -w @omini/mobile`                       | **18/20 passaram**; schema remoto Expo e React Native Directory falharam por rede (EAI_AGAIN/resposta inesperada). Exit 1, não aprovado integralmente.                                        |
| `EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 npm run check:dependencies -w @omini/mobile` | Checagem suplementar local: dependencies up to date. O próprio Expo alerta que validação offline é menos confiável.                                                                           |

Teste operacional adicional sem bootstrap: o carregamento direto de @omini/shared em Node 24.22.1 falhou com ERR_MODULE_NOT_FOUND. O import com o loader tsx existente passou, inclusive para AppModule com NODE_ENV=test e persistência desligada; nenhum provider foi instanciado e nenhuma conexão foi aberta. O launcher futuro foi corrigido para usar esse loader. O start completo continua pendente de Windows/SQL autorizados.

Não foram gerados novos bundles nesta preparação: os exports informados na auditoria anterior não são contabilizados como execução nova. Typecheck/mobile foram reexecutados e não substituem aparelho físico. Não houve instalação limpa ou atualização de dependências nesta rodada; package.json/lockfile seguem idênticos à base. Nenhum check foi removido, silenciado ou contornado. Não declarar CI aprovado: o online Expo precisa ser repetido no Windows em rede autorizada ou no GitHub Actions depois da publicação autorizada.

As três consultas SQL e os comandos de status, backup, deploy, GRANTs, startup e endpoints deste documento **não foram executados**. A sintaxe da preparação JS foi verificada localmente; os comandos PowerShell completos ainda precisam de ensaio no Windows autorizado. Não se comprovaram backup/restauração, locks, permissões, contatos/entrega, conexão TLS Prisma ou UI física nesta preparação.

## 11. Publicação isolada: proposta, não execução

Nenhum arquivo foi staged/commitado nesta preparação. Após autorização expressa, revisar o diff completo dos 77 arquivos e os hashes, separar commits completos e coerentes, por exemplo:

1. `feat(auth): cadastro v2 e identidade com outbox transacional` — shared, API/Auth, schema/migration/grants e testes API correspondentes, validadores/snapshots históricos e workflow de CI exigido pelo teste da API. Não separar a outbox de sua migration ou os contratos de seus consumidores.
2. `feat(mobile): entrada por perfil e recuperação segura de acesso` — telas/rotas, sessão, contato, revisão interna, checker de rotas e regressões mobile.
3. `chore(release): preparar homologacao controlada da fase 2.8` — documentação, manifesto, scripts de leitura/gate e seus testes. O gate cobre a entrega final, não necessariamente cada commit intermediário.

A distribuição exata deve preservar builds/testes entre commits; se shared/API e mobile exigirem contrato coordenado, reunir no mesmo commit funcional em vez de criar um intermediário quebrado. Publicar somente o resultado completo aprovado na branch da fase, nunca merge ou force push. Antes do push: fetch autorizado, conferir avanço remoto; se houver divergência/conflito, parar e informar, sem sobrescrever.

Não versionar .env/.env.homologacao/.env.migrations, chaves, backup SQL (.bak/.trn), arquivos de evidência, payloads, logs, exports locais, node_modules, dist ou .expo. Vários desses são ignorados, mas backups/evidências não devem sequer estar no repositório; `.gitignore` não é mecanismo de sigilo. `check:secrets` tem escopo limitado e não substitui inspeção de todos os novos arquivos. Templates só podem conter placeholders.

Depois de staging autorizado: `git diff --cached --check`, revisão da lista preparada, testes/gate e push normal exclusivamente em origin/feature/fase-2-8-cadastro-recuperacao-verificacao. Acompanhar CI sem desabilitar Expo/Doctor. Autorização de publicação não autoriza migration.

## 12. Prontidão e decisão pendente

Preparação de artefatos locais e gate offline concluídos. Recomenda-se aprovar sua revisão/publicação isolada para CI; ainda não liberar migration ou considerar homologação integral pronta. A homologação real só começa após aprovação do responsável, backup restaurável, isolamento comprovado e autorização específica para cada operação. Falhas online do Expo precisam de nova verificação em rede liberada antes de considerar CI aprovado. Fornecedores, SQL nativo, iPhone e Samsung continuam pendentes; não declarar fase homologada ou produção pronta.

## 13. Revisão de publicação autorizada — 30/11/2026

Esta seção é a revisão posterior à preparação acima. O responsável autorizou commit/push dos **mesmos 77 arquivos**, exclusivamente na branch da Fase 2.8. Não autorizou banco, produção, binários, TestFlight/App Store ou novas funcionalidades. A matriz foi incorporada a este documento para manter o inventário; seu hash no manifesto foi atualizado, sem alterar os 70 arquivos de implementação auditados.

### Fontes oficiais Apple e limite de atualização normativa

Referências oficiais a conferir antes da submissão:

- [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/): 1.2 (UGC), 1.5 (informações de contato), 2.1 (app completo/revisão), 3.1.1/3.1.3 (monetização), 4.8 (login) e 5.1.1/5.1.2 (privacidade/dados).
- [Offering account deletion in your app](https://developer.apple.com/support/offering-account-deletion-in-your-app/).
- [App privacy details](https://developer.apple.com/app-store/app-privacy-details/).
- [Privacy manifest files](https://developer.apple.com/documentation/bundleresources/privacy_manifest_files) e [Required reason APIs](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api).
- [Third-party SDK requirements](https://developer.apple.com/support/third-party-SDK-requirements/).
- [App Transport Security](https://developer.apple.com/documentation/security/preventing_insecure_network_connections).
- [Export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance) e [Submitting](https://developer.apple.com/app-store/submitting/).

**Limitação:** a consulta direta à página oficial de Guidelines foi tentada e bloqueada pelo proxy (CONNECT 403). Não foi possível confirmar a versão vigente desses textos nesta rede. A matriz usa esses requisitos conhecidos como referência e exige reconferência oficial atual antes de distribuição; não se afirma que mudanças normativas recentes foram verificadas. Também não se infere conformidade LGPD sem avaliação jurídica/operacional.

### Matriz de conformidade e evidências

P0 = bloqueador antes de submissão comercial/produção; P1 = obrigatório concluir/revalidar antes do lançamento; P2 = reavaliar ao introduzir o recurso. Nenhuma dessas pendências implementa outra fase ou impede, por si só, publicar código para revisão.

| Requisito Apple                                                              | Aplicabilidade                                                             | Situação/evidência técnica atual                                                                                                                                            | Risco                                                                                                      | Prioridade         | Etapa sugerida                                            | Status                |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------- | --------------------- |
| 5.1.1(i): política de privacidade acessível e metadados coerentes            | Há conta, contato, solicitações e reputação                                | Não foi encontrado link/política operacional na UI; app.json não é declaração App Store Connect. Jurídico/operador/retencão não homologados                                 | Usuário sem informação suficiente; rejeição                                                                | P0                 | Privacidade pré-lançamento, a autorizar                   | Pendente              |
| App Privacy: coleta, finalidade, vínculo e compartilhamento                  | Dados listados abaixo são vinculados à conta                               | Schema, controllers e adapters permitem inventário preliminar; formulário final/relays/infra não auditados                                                                  | Declarar "não coleta dados" seria incorreto                                                                | P0                 | Inventário final + App Store Connect                      | Pendente              |
| 5.1.1(v): iniciar exclusão dentro do app                                     | Omini cria contas próprias                                                 | Profile.tsx oferece logout/contato/perfis; não há endpoint/tela de exclusão. User.isActive não equivale a exclusão                                                          | Bloqueador de App Store; retenção indevida                                                                 | P0                 | Fluxo dedicado após homologação, sob autorização          | Pendente              |
| 1.2: filtro, denúncia, bloqueio e moderação UGC                              | Nome/bio profissional e descrições públicas; avaliações/textos armazenados | Há validação de formato/tamanho, não pipeline de moderação/denúncia/bloqueio. V2 não divulga comentários individuais                                                        | Conteúdo abusivo e ausência de resposta operacional                                                        | P0                 | Trust & Safety antes de submissão                         | Pendente              |
| 1.2/1.5: canal de suporte e contato publicado                                | Marketplace com conflitos e dados pessoais                                 | Botão Ajuda abre FAQ local em FlowUI.tsx; não comprova canal humano, URL de suporte ou SLA                                                                                  | Usuário não consegue denunciar/solicitar suporte                                                           | P0                 | Operação/suporte pré-lançamento                           | Pendente              |
| 5.1.1/5.1.2: minimização e autorização                                       | Telefone, consentimento e dados privados                                   | Consentimento separado de WhatsApp; contato condicionado ao atendimento; guards por ator; cinco autores/coortes na reputação. Retenção/contratos externos pendentes         | Proteções técnicas não garantem todo o ciclo de privacidade                                                | P1                 | Homologação SQL + revisão de retenção                     | Parcialmente atendido |
| Segurança de autenticação/credenciais                                        | Login e recuperação reais                                                  | Argon2id, JWT com sessão, rotação, reset revogador e provas HMAC; novos testes locais aprovados, SQL real pendente                                                          | Corridas/infra precisam de prova nativa                                                                    | P1                 | Homologação controlada 2.8                                | Parcialmente atendido |
| Armazenamento seguro no dispositivo                                          | Sessão e operações pendentes                                               | SecureStore WHEN_UNLOCKED_THIS_DEVICE_ONLY; nenhum AsyncStorage encontrado; lembrar-me transitório e tombstone de revogação                                                 | Keychain pode sobreviver à reinstalação; exclusão deve revogar servidor e limpar dados próprios            | P1                 | Aparelhos + exclusão futura                               | Parcialmente atendido |
| ATS/HTTPS e produção                                                         | Autenticação e dados pessoais trafegam                                     | AuthApi/MarketplaceHttp recusam HTTP fora de **DEV**. **Introspecção Expo gera NSAllowsArbitraryLoads=true e exceção localhost**, embora app.json não declare manualmente   | Exceção ampla no projeto nativo pode permitir tráfego não protegido; não aprovar binário assim sem revisão | P0                 | Configuração nativa de produção/ATS antes de distribuição | Parcialmente atendido |
| Permissões iOS mínimas e justificativas                                      | App atual não usa câmera/GPS/microfone/contatos/biometria                  | Introspecção inclui NSFaceIDUsageDescription padrão do plugin SecureStore; código não usa requireAuthentication. Nenhuma permissão foi adicionada nesta revisão             | Declaração desnecessária/inglês padrão deve ser removida ou justificada no build final                     | P1                 | Revisão do plugin/Info.plist nativo                       | Parcialmente atendido |
| PrivacyInfo.xcprivacy e required-reason APIs                                 | Dependências RN/Expo acessam APIs cobertas                                 | Arquivos presentes em RN, expo-constants e expo-file-system; exemplos de categorias/códigos abaixo. ios.privacyManifests está vazio na config do app                        | Presença no npm não prova inclusão/justificação no archive                                                 | P0                 | Xcode archive/privacy report e justificativas reais       | Parcialmente atendido |
| Assinatura de SDKs sujeitos às regras Apple                                  | Dependências nativas podem estar na lista vigente                          | Não há IPA/archive, Pods resolvidos nem validação de assinatura nesta máquina                                                                                               | SDK/manifests podem não cumprir exigência atual; lista oficial bloqueada nesta rede                        | P0                 | Auditoria de SDK/binary distribution antes de submissão   | Pendente              |
| ATT/rastreamento                                                             | Nenhuma integração publicitária explícita encontrada                       | Dependências diretas/config/código não revelaram SDK de ads/attribution. Manifests inspecionados dizem NSPrivacyTracking=false; isso não descreve todo o backend/fornecedor | Não concluir ausência de tracking de todo o produto sem inventário externo/native                          | P1                 | Revisão App Privacy + SDKs finais                         | Parcialmente atendido |
| 4.8 Sign in with Apple                                                       | Login atual somente próprio por e-mail/senha                               | Não foi integrado login social/terceiro                                                                                                                                     | Reavaliar se Facebook/Google/outro for adicionado                                                          | P2                 | Antes de login de terceiro                                | Não aplicável         |
| 3.1.1/3.1.3: assinaturas digitais e serviços físicos                         | Planeja assinatura mensal de prestadores; contratação física é outro fluxo | Não há cobrança implementada. Acesso digital/leads não é automaticamente isento por ser marketplace de serviço físico                                                       | Escolha errada de cobrança/IAP ou links externos; regras variam por storefront/entitlement                 | P0 antes de cobrar | Desenho de monetização sob autorização e regra vigente    | Pendente              |
| 2.1: build completo, conta de revisão, backend acessível e SDK/Xcode aceitos | Obrigatório para futura distribuição                                       | Expo Go/bundle não são archive de Omini; identidade está deliberadamente restrita a homologação; fornecedor/produção ausentes                                               | App Review não consegue validar serviço completo                                                           | P0                 | Release nativa e infraestrutura comercial                 | Pendente              |
| Export compliance/criptografia                                               | TLS/Keychain no mobile; AES da outbox é backend                            | Não foi preenchido formulário nem ajustada ITSAppUsesNonExemptEncryption                                                                                                    | Não escolher isenção ou declaração sem classificar código/SDK efetivamente embarcado                       | P1                 | App Store Connect e análise de exportação                 | Pendente              |

Nenhuma linha da matriz equivale a aprovação Apple. Itens atendidos apenas por evidência estática estão marcados parcialmente atendidos quando dependem de operação/build real.

### Inventário preliminar para App Privacy

| Dados observados                                        | Onde/finalidade                                                       | Vínculo/visibilidade                                                                                                      | Declaração preliminar a revisar                                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Nome, e-mail, celular                                   | User/AuthCredential, cadastro, login, contato e verificação           | Vinculados à conta. Nome profissional é público por escolha; e-mail/celular não integram catálogo privado automaticamente | Contact Info / Name, Email Address, Phone Number; finalidade App Functionality                                                       |
| WhatsApp declarado, consentimento e perfis              | User/ClientProfile/ProviderProfile                                    | Vinculados; WhatsApp não concede verificação nem consentimento                                                            | Informação adicional de conta/outros dados conforme formulário vigente, sem inventar categoria                                       |
| ID de usuário/sessão, datas e estados de autenticação   | AuthSession/RefreshToken; autorização/auditoria/segurança             | Vinculados internamente, não usados como ID de publicidade                                                                | Identifiers/User ID e demais categorias aplicáveis; não marcar como anônimos por usar UUID                                           |
| Senha/hash, hashes de refresh/provas e verificação      | Argon2id, HMAC, IdentityChallenge/ContactVerification                 | Segredos internos; senha bruta não é persistida. Outbox guarda e-mail cifrado temporário, não token de entrega            | Mapear coleta/finalidade conforme definição Apple; não declarar automaticamente como categoria Sensitive Info ou como "não coletado" |
| Bio, serviços, títulos e descrições                     | ProviderProfile/ProviderService, catálogo                             | Parte pública e associada ao prestador; precisa moderação                                                                 | User Content/Other User Content; finalidade funcionamento do marketplace                                                             |
| Solicitações, descrições, histórico e snapshots de nome | ServiceRequest/ServiceRequestEvent                                    | Participantes autorizados; textos podem conter dados pessoais inseridos pelo usuário                                      | Other User Content e demais categorias efetivamente presentes; proteção e retenção operacional                                       |
| Cidade/UF e bairro legado                               | Perfis, áreas e solicitações                                          | Localização fornecida, sem GPS nem permissão de localização no código atual                                               | Avaliar Coarse Location conforme definição vigente; não declarar coleta de localização precisa/GPS inexistente                       |
| Notas, comentários e autoria interna                    | ServiceReview/ParticipantReview/ReputationBatch                       | Autoria/solicitação preservadas internamente; V2 divulga agregados/coortes, não comentários/IDs/datas individuais         | User Content; anonimato da apresentação não transforma o banco inteiro em dado anônimo                                               |
| IP para limite e logs da infraestrutura                 | Guard em memória; hospedagem/relay não auditados                      | Uso antifraude/segurança; retenção de infra desconhecida                                                                  | Investigar operadores/logs antes de declarar Diagnostics/Usage Data ou ausência dessas categorias                                    |
| Dados enviados ao relay/WhatsApp                        | E-mail/SMS para entrega; WhatsApp externo voluntário após autorização | Relay recebe destinatário e prova necessária; aplicação de terceiros tem sua política                                     | Inventariar operadores/suboperadores e finalidades; não confundir comunicação funcional com tracking                                 |

Não foi encontrado SDK explícito de anúncios/analytics no app, mas isso não permite responder "Data Not Collected" ou concluir que toda infraestrutura não rastreia. Não selecionar categorias de publicidade, personalização ou analytics sem evidência real. Listar armazenamento, operadores, países de processamento, base/consentimento, prazos de retenção e canal de direitos com apoio jurídico; não declarar conformidade LGPD integral.

### Exclusão de conta: requisito não implementado

Local proposto: **Minha conta → Privacidade e segurança → Excluir minha conta**, com confirmação clara e autenticação recente proporcional ao risco. Deve iniciar exclusão real da única conta e dos dois perfis, não só sair/desativar perfil nem obrigar contato com suporte como único caminho.

Estratégia futura, dependente de aprovação e modelagem incremental:

1. Revogar sessões/provas, cancelar jobs, ocultar perfil/serviços imediatamente e limpar SecureStore/cache/filas próprias após confirmação; reinstalar/desinstalar não substitui esse processo.
2. Apagar credenciais/contatos e remover ou anonimizar de forma efetiva os dados não sujeitos a retenção justificada. FKs NoAction e unicidade de e-mail exigem desenho próprio; não aplicar cascatas cegas.
3. Inventariar snapshots de nome, descrições, histórico/eventos e comentários, não apenas User. Restringir exceções de retenção com finalidade, fundamento, prazo e acesso auditável. Pseudonimização por UUID isoladamente não é anonimização irreversível.
4. Preservar direitos do outro participante e tratar solicitações em aberto por processo definido, sem recusar indefinidamente a exclusão. Avaliações honestas/estatísticas só podem ser retidas quando realmente anônimas ou amparadas por retenção justificável.
5. Se uma avaliação deixar de ser elegível, respeitar a regra de ocultar coorte incompleta, sem recalcular histogramas que permitam inferir nota individual. Não expor autor/contratação durante exclusão, denúncia ou disputa.
6. Definir resposta ao usuário, tratamento de falhas e retenção de backups. Após restore, reaplicar exclusões/revogações para não ressuscitar contas/sessões. Guardar somente o necessário para obrigações legais demonstráveis.

Nenhuma dessas ações foi implementada ou executada agora. Pendência P0 para distribuição.

### UGC, denúncias e suporte: requisitos não implementados

Definir filtro de conteúdo impróprio nos textos públicos, denúncia contextual de conteúdo/usuário, bloqueio de abusadores, triagem humana com prazos, remoção e contestação, trilha restrita e um canal de contato publicado/operacional. O FAQ Ajuda existente não satisfaz sozinho moderação ou suporte. Validação Zod de tamanho/nota não é filtro de abuso. Comentários privados V2 reduzem exposição, mas bios/serviços continuam UGC público.

Portfólios/fotos e chats futuros precisam de revisão adicional antes de existir upload. Bloquear usuário não pode apagar evidência de contratação ou tornar atendimento ativo invisível de forma insegura; desenhar acesso mínimo e resolução de disputas. Não adicionar endpoints, tabelas ou UI nesta entrega.

### SDKs, ATS e permissões: evidência estática adicional

Foi executado `EXPO_NO_DOTENV=1 EXPO_OFFLINE=1 expo config --type introspect --json`, sem criar projeto nativo ou ler .env. O resultado em memória inclui NSAllowsArbitraryLoads=true, exceção HTTP localhost e NSFaceIDUsageDescription em inglês gerada pelo plugin SecureStore. A configuração-fonte não foi modificada. Antes de release nativa: restringir ATS de produção sem quebrar o desenvolvimento, confirmar HTTPS em todos os canais e remover a declaração Face ID se continuar sem biometria. Não introduzir câmera/GPS/contatos/ATT desnecessários.

PrivacyInfo.xcprivacy foi encontrado em expo-constants (UserDefaults CA92.1), expo-file-system (FileTimestamp 0A2A.1/3B52.1, DiskSpace E174.1/85F4.1), RN (FileTimestamp C617.1/UserDefaults CA92.1), timing/boost (SystemBootTime 35F9.1) e dependências glog/RCT-Folly. Esses são **valores observados**, não justificativas inventadas nem aprovação de uso. Os manifests inspecionados declaram tracking=false/collectedDataTypes vazio para seus SDKs; isso não descreve a coleta do Omini no servidor.

Não existe archive, IPA, lista final de Pods, relatório de privacidade agregado ou validação App Store Connect nesta máquina. Conferir a inclusão dos manifests, APIs realmente chamadas, razões vigentes, SDKs listados pela Apple e assinatura/proveniência quando aplicável à forma de distribuição, além de Xcode/SDK/iOS mínimo exigidos no momento. Não inferir versão mínima suportada apenas de template introspectado. Expo Go pertence a outro binário e não prova essa conformidade do Omini.

### Dependências vulneráveis: resultado novo e triagem

`npm audit --json --ignore-scripts` retornou exit 1: **36 alertas (8 altos, 28 moderados, 0 críticos)**. Alertas em pacotes pais não representam necessariamente 36 falhas independentes. Não foi executado npm audit fix, downgrade ou mudança de lockfile/overrides.

| Família/versão instalada                                      | Evidência da auditoria                                                                                                                                                                                                       | Exposição encontrada nesta fase                                                                                                    | Decisão                                                                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| multer 2.4.0 / @nestjs/platform-express 11.2.8                | [GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m), DoS com fileFilter assíncrono                                                                                                                      | Nenhum FileInterceptor/middleware multipart ou upload nos endpoints atuais; DTOs JSON. Dependência ainda está instalada no backend | Atualização/hardening antes de expor multipart; acompanhar como débito alto de dependência, não afirmar ausência de risco |
| sharp 0.34.5                                                  | [GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj), [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c), [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) | Dependência dev usada pelos scripts de assets locais; não há processamento de imagem do usuário na API                             | Não aceitar imagem não confiável/portfólio nesse caminho; upgrade compatível sob revisão antes de release                 |
| effect 3.21.0 / cadeia Prisma config                          | [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw), ReDoS em TemplateLiteral                                                                                                                           | Não há import direto no domínio HTTP; uso identificado na cadeia CLI/config. O lock não o marca simplesmente como dev-only         | Rever upstream/transitivo sem trocar Prisma 6.19.3 de forma incompatível; não declarar corrigido                          |
| deepmerge-ts 7.1.5 / cadeia Prisma config                     | [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx), exaustão de pilha com grafo recursivo                                                                                                              | Config/schema são arquivos locais revisados; não foi localizado uso com payload arbitrário de requisição                           | Revisão de atualização da ferramenta separada, sem forçar Prisma 7                                                        |
| Jest/Expo fingerprint/glob/minimatch/typescript-eslint e pais | 28 moderados no relatório npm, incluindo transitivos                                                                                                                                                                         | Ferramentas de teste/build/lint e respectivas cadeias; não provar segurança apenas por classificá-las como tooling                 | Tratar em manutenção compatível; nunca aplicar sugestões de downgrade Expo/Jest para apenas zerar audit                   |

Não foi identificado nesta revisão um exploit crítico alcançável dos novos endpoints que impeça publicar código para revisão. Isso não é aprovação para produção ou dispensa dos alertas altos. Upgrade de dependências/arquitetura fora dos 77 arquivos não está sendo implementado automaticamente. Tratar os alertas antes da exposição comercial e reavaliar ao adicionar upload/novos SDKs.

### CI e fronteiras de execução

quality.yml inclui a branch autorizada em push e PR, com somente contents:read. Não contém deploy, distribuição, migration, GRANT, seed ou publicação de binário. O postinstall do workspace API chama o gerador JS oficial Prisma (skipDownload, sem engine nativo/conexão); não chama status/deploy/db:check. O wrapper de testes remove URLs/chaves herdadas e desabilita persistência/transportes; os testes HTTP usam loopback/doubles. Export/config estáticos não inicializam a API.

Foram inspecionados os hooks instalados: geração Prisma/@prisma/client e download/build de engines, argon2, esbuild, @parcel/watcher e sharp; não há chamada SQL de implantação nesses hooks. Há também @scarf/scarf com hook de estatísticas de instalação Node: revisar a política de telemetria do ambiente de build; isso não é SDK publicitário embarcado no iOS e não comprova ausência de tracking do produto. Não foi realizada instalação nesta rodada.

O workflow mantém falhas como bloqueadoras, não usa continue-on-error e não teve controles removidos. O gate de manifesto e seus oito testes são comandos manuais documentados, não passos novos de CI nesta entrega. npm audit é evidência adicional local, não gate novo silenciosamente desabilitado. Nenhuma conexão SQL é necessária ao CI; verificar também qualquer novo hook de dependência em futuras atualizações.

A API api.github.com foi tentada por gh e retornou Forbidden nesta rede. Após push, usar página pública Actions como alternativa; se o resultado não estiver acessível, relatar explicitamente CI não confirmado e fornecer link. Nenhuma aprovação/homologação é presumida por push bem-sucedido.

### Verificações novas antes do commit/push

Nesta revisão de publicação foram executados novamente: API **327 aprovados** (zero falhas/skips/cancelados), mobile isolado **242 aprovados em 24 suítes** (44,334 s), typecheck, lint, build API, Prisma validate (18 modelos), check:migrations estático, 42 rotas, check:mobile-runtime (2.8-mobile-r1 / 0802c8b322e8c594), check:brand, verificador dos 77 arquivos, seus oito testes e check:secrets. Nenhuma execução do banco ou fornecedor fez parte desses testes. Resultados desta seção são novos, distintos dos da preparação anterior.

A matriz Apple e este registro são documentação adicionada ao arquivo já autorizado. O manifesto atualiza apenas hashes dos artefatos de preparação; os 70 hashes de implementação continuam os auditados. As pendências App Store/fornecedor/SQL não foram implementadas ou marcadas como resolvidas. O npm audit não foi tratado como aprovado: há alertas altos/moderados documentados acima, com triagem e sem mudança automática de versões. Preservar os controles no CI e conferir o head SHA publicado antes de interpretar qualquer execução.
