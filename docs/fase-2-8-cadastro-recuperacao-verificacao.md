# Omini — Fase 2.8: cadastro, entrada, recuperação e contatos

## 1. Resumo executivo

Branch exclusiva `feature/fase-2-8-cadastro-recuperacao-verificacao`, criada de `feature/fase-2-6`, commit `90cb4b1ad62a4b66411b1b86b8eb56373113ad50`, com working tree inicialmente limpa e referência remota conferida. Sem commit, push, merge, acesso SQL, migration aplicada, seed, GRANT executado, envio real ou alteração de `.env` local.

Cadastro único com Cliente/Prestador/Ambos, contato comum, entrada por serviços cadastrados, opção de persistência e recuperação/verificação foram integrados à arquitetura existente. Integrações de envio ficam desabilitadas por padrão. A entrega não incorpora push remoto, redução da janela de avaliações para sete dias, pagamentos ou outras fases.

## 2. Diagnóstico inicial

- Autenticação real, Argon2id, JWT de 15 minutos, refresh opaco com rotação/replay e família absoluta de trinta dias já existiam; foram preservados.
- Cadastro já criava um ou dois perfis e respondia 202 de forma neutra, inclusive duplicidade. Não se criou outro modelo de conta nem login automático após cadastro, que poderia distinguir e-mails existentes.
- `ContactFields`, normalização/máscara brasileira, `User.phone`, `hasWhatsapp` e consentimento já existiam; o formulário restringia os campos ao cliente. Agora o cadastro novo coleta contato nos três casos.
- `ModeProvider` e `AuthForm` preferiam cliente; agora usam uma projeção autenticada limitada à existência de um serviço do próprio prestador. Serviços temporariamente inativos contam como cadastrados. Perfil profissional inativo nunca ganha preferência/permissão.
- SecureStore, fila serial de autenticação e tombstone de revogação offline já existiam. Lembrar-me reutiliza essas estruturas.
- Auditoria de Auth, contatos, schema, rotas e testes não encontrou recuperação de senha ou verificação posterior implementadas. Foram acrescentadas separadamente, sem alterar os contratos de contratação/reputação.

## 3. Arquitetura e decisões de segurança

`AuthModule` incorpora `IdentityController`, `IdentityService`, repositório Prisma, outbox SQL durável e adapter HTTPS. Não há repository em memória ou fornecedor fictício selecionável por configuração de produção; os doubles existem somente em testes.

```mermaid
flowchart LR
  Mobile[Mobile e sessão existente] --> API[Auth JWT e rate limiting]
  API --> Domain[IdentityService]
  Domain --> Repo[Prisma: transações Serializable]
  Repo --> SQL[(Artefatos SQL Server preparados)]
  Domain --> Queue[Outbox SQL cifrada de recuperação]
  Queue --> Relay[Relay HTTPS explicitamente configurado]
  Domain --> Relay
```

### Entrada e persistência

`AuthUser.hasProviderServices` é opcional para compatibilidade. A consulta autenticada lê no máximo um ID de serviço do perfil relacionado ao próprio usuário, sem catálogo global ou IDs arbitrários do cliente. Não filtra `isActive` do serviço: um serviço pausado continua sendo cadastro real. A projeção é obtida no fluxo Auth existente; não há consulta HTTP por renderização. O plano/quantidade de round trips ORM ainda requer medição no SQL real.

Somente cliente → cliente; somente prestador → painel/configuração já existentes; ambos com serviço → prestador; ambos sem serviço → cliente. Uma intenção válida ou rota privada explícita tem prioridade quando o perfil correspondente estiver autorizado. A escolha de entrada é capturada por geração de login/restauração; trocar manualmente de modo ou sincronizar a conta não a sobrescreve. Um login novo, inclusive da mesma conta, reavalia a regra. A conta anterior não compartilha modo, catálogo demonstrativo, credenciais ou estado de verificação com a seguinte.

Lembrar-me inicia habilitado para conservar as sessões antigas. Desabilitado, tokens ficam somente em memória; refresh também não os persiste. Reiniciar cria estado convidado. Logout continua gravando **somente a intenção de revogação** antes de limpar a sessão, mesmo no modo transitório: essa credencial nunca é usada para restaurar login. Falha no armazenamento não é tratada como logout seguro. A validade absoluta no servidor não muda.

### Credenciais temporárias

- Reset: token opaco de 256 bits/43 caracteres, derivado por HMAC da chave própria e ID aleatório do trabalho, até quinze minutos desde a emissão da prova. A mesma operação reutiliza a credencial sem renovar o prazo; não se armazena token para entrega. Busca inicial por HMAC do propósito, e-mail normalizado e token evita consultas que distingam existência de e-mail ao receber um token aleatório.
- Verificação: seis dígitos de `randomInt`, HMAC com chave própria incluindo finalidade, usuário e destinatário exato. Provas de e-mail, celular e reset não são intercambiáveis.
- Chave `IDENTITY_CHALLENGE_SECRET` independente do JWT, no mínimo 48 bytes; não contém valor real no Git. Rotacioná-la invalida provas pendentes e a leitura dos recibos de verificação anteriores; exige plano de reverificação, não backfill de titulares.
- Datas críticas e prazo vêm de `SYSUTCDATETIME()` no SQL; comparação estrita no instante de expiração. Até cinco tentativas por prova numérica, cooldown de sessenta segundos e no máximo dez emissões por destinatário/finalidade em uma hora, além dos limites Auth por IP/e-mail.
- Estado de entrega PENDING/SENT/FAILED. Apenas SENT pode ser consumido. Uma confirmação HTTP positiva do relay é necessária para SENT; status de verificação só muda após consumo válido.
- Operações usam Serializable, bloqueio `UPDLOCK,HOLDLOCK`, compare-and-set e até duas repetições de deadlock/conflito P2034, sem repetir envio externo dentro da transação.
- Reset consome a prova, atualiza Argon2id e revoga todas as famílias/sessões e provas pendentes em uma transação, cancelando também os trabalhos de recuperação anteriores do mesmo destinatário. Não autentica automaticamente. Login compara atomicamente o hash efetivamente validado, impedindo uma sessão com senha antiga após um reset concorrente. Guards continuam consultando sessão/conta ativas.
- Reenvio substitui provas anteriores da mesma finalidade. Não são apagados usuários, solicitações, eventos, avaliações ou provas consumidas.

### Resposta neutra e outbox

A recuperação pública aguarda somente uma gravação durável com a mesma estrutura para todo e-mail válido. O lookup de conta e o transporte ocorrem depois, no worker. A resposta 202 não confirma envio: é igual para conta existente/desconhecida/desativada, cooldown ou falha individual de entrega. Ausência global de transporte, capacidade esgotada e falha de persistência retornam indisponibilidade genérica antes de distinguir contas; nunca se responde aceitação se a gravação falhar.

`RecoveryOutbox` substitui a antiga fila em memória. Guarda somente e-mail cifrado com AES-256-GCM (IV aleatório, AAD vinculada ao ID e chave derivada por HKDF), HMAC do destino e estado do processamento; nenhum token/código de entrega é persistido. Tem até duzentos trabalhos ativos, dois executores por processo, polling de dois segundos, lease de sessenta segundos com compare-and-set e até cinco tentativas com espera crescente, por até quinze minutos. O aplicativo pode estar fechado. Reiniciar a API retoma os trabalhos gravados; leases abandonados são retomados. A falha de um executor não libera o limite local nem a espera de shutdown enquanto o outro segue ativo.

Falha transitória mantém a prova PENDING e agenda nova tentativa com a mesma credencial, ID e expiração original. Apenas confirmação positiva do relay permite SENT. O header `Idempotency-Key` é estável por operação: o relay deve honrá-lo, mas não existe garantia de envio exatamente uma vez sem esse contrato externo. Uma falha entre aceite do relay e gravação do ACK pode produzir nova entrega do mesmo token. Prova consumida, substituída, expirada ou invalidada não é recriada pelo retry. Destinatários cifrados são apagados dos trabalhos processados/esgotados/expirados; os registros de controle são preservados. Reset cancela jobs pendentes do mesmo destino atomicamente. O worker verifica a conta ativa e o contato atual antes da emissão.

O backup/recuperação SQL, comportamento nativo de locks e a idempotência real do relay ainda precisam de homologação. Rotacionar a chave exige drenar ou encerrar jobs pendentes e reverificar contatos conforme política; não existe fallback de chave ou destinatário em texto claro.

## 4. Funcionalidades e compatibilidade

| Área          | Implementação                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cadastro      | Três opções acessíveis, uma conta e um formulário. Nome/e-mail/senha e celular/WhatsApp nos três perfis. Duplicidade continua neutra.                                                 |
| Consentimento | Cliente/Both exigem consentimento explícito; prestador exclusivo envia `shareContact=false`. WhatsApp declarado não concede consentimento nem verificação. Telefone continua privado. |
| Entrada       | Projeção por serviço real, perfis ativos, intenções e mudança manual preservadas. Sem depender de verificações de contato para login de contas antigas.                               |
| Lembrar-me    | SecureStore existente quando solicitado; sessão transitória em memória; revogação offline preservada.                                                                                 |
| Recuperação   | Rotas públicas próprias, token de alta entropia, reset e revogação atômicos; nenhum JWT/token de login reaproveitado como prova.                                                      |
| E-mail        | Solicitação/confirmação autenticadas, código e estado privado. Transporte real depende de configuração aprovada.                                                                      |
| SMS           | Mesmo domínio de prova, telefone brasileiro atual e indisponibilidade explícita sem fornecedor. Não é obrigatório no piloto.                                                          |

### Contratos

- `POST /api/auth/register`: novo campo opcional `registrationVersion: 2`. V2 exige contato para todos os perfis; sem versão mantém o contrato legado de prestador sem contato. Cliente continua exigindo contato/consentimento em ambas as versões. A nova aplicação envia V2.
- `hasProviderServices` e `identityAvailable` são adições opcionais a `AuthUser`. API antiga sem projeção conserva entrada legada do cliente para conta dupla; exige API nova para a regra completa. Capacidade de identidade desabilitada/ausente não consulta tabelas novas na tela da conta.
- `POST /api/auth/password/forgot`: `{email}`, 202 neutro; 400 validação, 429 limites, 503 indisponibilidade global.
- `POST /api/auth/password/reset`: `{email,token,password}`; 200 sem tokens de sessão, 400 prova inválida/expirada/consumida, 429/503 seguros. Confirmação da senha é uma validação adicional da interface.
- `GET /api/auth/identity`: JWT obrigatório; retorna somente os quatro booleanos do contrato `IdentityStatus`.
- `POST /api/auth/{email|phone}/verification/request`: JWT, corpo vazio, 202 após aceite; 429 cooldown, 503 indisponibilidade.
- `POST /api/auth/{email|phone}/verification/confirm`: JWT, `{code}` de seis dígitos; 200 com estado privado; 400 prova inválida, 401 sessão, 429 limites.

Não se aceita `userId`, e-mail ou telefone arbitrário nas verificações autenticadas. API é a autoridade dos perfis. Retorno e-mail/celular de contato antigo, catálogo, solicitações, cancelamentos, janela de avaliações **14 dias**, reputação anônima e avisos internos permanecem sob as regras existentes.

**Atualização coordenada:** publicar API compatível com V2 antes do aplicativo novo; o schema/fornecedor não são necessários para os blocos cadastro/entrada/lembrar-me com identidade desligada. Cadastro do aplicativo novo contra API antiga estrita será recusado por causa de `registrationVersion`; não afirmar compatibilidade inversa irrestrita. A API nova continua atendendo o app antigo. Endpoint/capacidade novos não tornam verificação obrigatória para contas existentes.

## 5. Arquivos

Os caminhos e finalidade estão agrupados ao fim deste documento. Não se alteraram dependências, lockfile, factory TLS nem migrations históricas. Os testes legados de schema foram adaptados para comparar a migration da Fase 2.6 com seu snapshot de quinze modelos; a nova validação exige todos os campos/índices anteriores idênticos e exatamente três modelos adicionais. A contagem do Prisma Client passa legitimamente de quinze para dezoito. O teste de cadastro antigo agora escolhe a opção acessível Ambos, mantendo as assertivas anteriores.

## 6. Banco: artefatos preparados, não aplicados

Migration: `20261129000000_identity_access`.

- Cria **IdentityChallenge**: UUID, FK User, propósito, HMACs, UTC de criação/expiração/consumo, tentativas e estado de entrega; índices por ator/finalidade/data, destinatário/finalidade/data, propósito/hash e expiração.
- Cria **ContactVerification**: chave composta User UUID/finalidade, HMAC do destinatário, data UTC de verificação/invalidação. Só existe recibo após prova; nenhuma conta histórica recebe verificação inventada.
- Cria **RecoveryOutbox**: destinatário cifrado, HMAC do destino, datas UTC, lease por UUID, tentativas, conclusão/falha e dois índices para polling/cancelamento. Sem FK User: a gravação pública deve ocorrer antes de verificar existência de conta. CHECKs limitam tentativas, coerência de datas, pares de lease, exclusão entre estados terminais e limpeza do ciphertext.
- CHECKs: propósitos, hash hexadecimal, 0–5 tentativas, estados de entrega e coerência de datas. FKs sem cascata; não recria tabelas existentes.
- Cria trigger **User_InvalidateIdentity**: alterações canônicas de e-mail/telefone invalidam recibos/provas respectivos; desativar conta consome provas pendentes. Impede reativação silenciosa no caso A→B→A. Atualiza somente IdentityChallenge e ContactVerification. Não modifica o telefone/e-mail fornecido pelo usuário nem o fluxo de contratação.
- A definição do trigger é compilada com `sys.sp_executesql` após as tabelas e dentro da mesma transação, com XACT_ABORT/TRY-CATCH/rollback, sem GO. Preserva o cuidado com SQL 207 identificado anteriormente.
- Bloqueia banco diferente de OminiDB e porta SQL local diferente de 15433. O runner existente continua exigindo 127.0.0.1:15433 e `omini_migrator`; runtime `omini_app`; `schema.prisma = sqlserver`, `migration_lock.toml = mssql` preservados.

`docs/sql/identity-runtime-permissions.sql` prepara SELECT/INSERT das três estruturas novas, UPDATE apenas das colunas de estado/recibo e `AuthCredential.passwordHash`/`AuthSession.revokedAt`, incluindo `updatedAt` nessas duas tabelas porque Prisma escreve automaticamente esse campo. A revisão final identificou e corrigiu essa necessidade no artefato e na regressão estática, sem executar concessões. Sem DELETE, roles amplas, CONTROL ou permissões administrativas. Rever concessões herdadas. O migrador precisa dos direitos DDL já revisados e ALTER pontual em User para criar o trigger; não conceder db_owner para contornar falhas. A aplicação dos GRANTs e a prova de ownership chaining do trigger requerem autorização e SQL nativo.

Nenhum SQL desta fase foi executado. A migration pendente foi ampliada nesta auditoria para incluir a outbox; revisar o novo checksum antes da primeira aplicação. Mudança estrutural depende de ensaio no banco isolado, comparação dos dados anteriores e autorização específica.

## 7. Testes e resultados

Ambiente executado: Node.js 24.22.1, npm 11.9.0, Expo 58.1.0, React Native 0.88.1, React 19.3.0 e Prisma 6.19.3. Não houve atualização de dependências ou lockfile. A versão do Expo é a que já estava instalada na base.

| Comando/verificação                                    | Resultado real                                                                                                                |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `npm test -w @omini/api` e `npm test -w @omini/mobile` | **327 testes API e 242 mobile aprovados**, 24 suítes mobile; zero falhas e zero testes ignorados.                             |
| `npm run typecheck`                                    | API, mobile e shared aprovados.                                                                                               |
| `npm run lint`                                         | Aprovado.                                                                                                                     |
| `npm run build:api`                                    | Aprovado.                                                                                                                     |
| `npm run prisma:generate -w @omini/api`                | Cliente gerado sem conexão SQL.                                                                                               |
| `npm run prisma:validate -w @omini/api`                | Schema válido, com dezoito modelos.                                                                                           |
| `npm run check:migrations -w @omini/api`               | Aprovado: estrutura incremental, sete hashes históricos, trigger, guards e permissões preparados. Apenas análise de arquivos. |
| `npm run check:routes`                                 | Aprovado: 42 rotas.                                                                                                           |
| `npm run check:mobile-runtime`                         | Revisão `2.8-mobile-r1`, fingerprint `0802c8b322e8c594`.                                                                      |
| `npm run check:secrets` e `git diff --check`           | Aprovados; nenhum `.env` local faz parte do diff.                                                                             |
| `npm run check:dependencies -w @omini/mobile`          | Consulta online **bloqueada pelo proxy** (`Forbidden`). Não declarar esta verificação online aprovada.                        |
| Checagem suplementar com `EXPO_OFFLINE=1`              | Dependências alinhadas à matriz local; o próprio Expo alerta que a validação offline é menos confiável.                       |
| `export:ios`                                           | Bundle Hermes iOS gerado com a URL pública de exemplo `http://192.0.2.10:3001/api`, sem acessar a API.                        |
| `export:android`                                       | Bundle Hermes Android gerado com a mesma URL pública de exemplo, sem acessar a API.                                           |

Os 42 novos testes API e 30 novos testes mobile cobrem os três perfis, consentimento, serviços pausados, entrada inicial/restauração rápida, intenções de contratação/deep links, troca de conta, lembrar-me e revogação offline, respostas neutras, reset concorrente/uso único, revogação de sessões, códigos corretos/incorretos/expirados, limite de tentativas/cooldown, destinatário/finalidade, indisponibilidade de transporte e estado visual. Testes HTTP inicializam controllers/guards Nest reais com repositório e entrega de teste; testes do repositório Prisma usam transações ORM simuladas. **Não validam SQL Server nativo nem entrega real.**

Falhas encontradas durante o desenvolvimento foram corrigidas antes da regressão final: restauração muito rápida não consumia corretamente a entrada inicial (agora há um marcador por geração de sessão); um double antigo de `Response` não tinha headers necessários ao `Retry-After` (substituído por `Response` real); e uma mutação estática de trigger revelou validação insuficiente de um dos joins, agora exigidos nos dois comandos. Tipos locais das novas rotas foram regenerados pelo gerador oficial do Expo. Uma invocação isolada do teste de workflow a partir da raiz usou o diretório errado; a execução final pelo runner da API passou. Asserções de segurança não foram removidas ou desabilitadas.

Não foram executados instalação limpa nesta fase (as dependências existentes foram preservadas), SQL nativo, migrations, seeds, GRANTs, serviços de entrega, testes físicos ou CI remoto. A verificação online do Expo precisa ser repetida em rede autorizada antes da publicação/homologação.

## 8. Segurança e riscos residuais

Provas/hash/destinatários não entram em respostas, navegação, logs ou analytics. Senhas não são persistidas no mobile. Erros usam mensagens seguras; respostas de erro recebem no-store. A interface e o servidor compartilham normalização brasileira e política ASCII de e-mail compatível com o validador anterior.

O estado de UI é associado à conta e geração de login. Instâncias antigas do adapter mobile recusam operações após troca de identidade, inclusive na mesma conta; respostas atrasadas não atualizam a identidade seguinte. Solicitações privadas compartilham a serialização de refresh/logout existente.

Limites residuais: rate limiting por IP é local ao processo; a emissão e tentativas críticas têm controle persistente, mas múltiplas instâncias precisam de limitador distribuído antes de escala. A outbox requer disponibilidade e backup SQL; não depende da memória do processo para reter trabalhos aceitos. HMAC exige guarda/rotação segura da chave independente. Inboxes, SMS/operadoras e relay são dependências externas; aceite não garante entrega final. Confirmar orçamento antifraude, quotas, LGPD/operador, retenção e proteção de destinos no relay antes de SMS real. Não existem moderação/antifraude ou métricas de entrega comerciais completas nesta fase.

## 9. Transportes externos

Adapter HTTPS preparado para relay aprovado: POST no endpoint configurado, `Authorization: Bearer` no header, corpo `{channel,destination,purpose,secret,expiresInSeconds}` e `Idempotency-Key` estável para recuperação. O TTL enviado corresponde ao tempo restante, sem estender a prova em retries. Aceita apenas HTTP 200/202 com `{accepted:true}`. Timeout de cinco segundos, redirects recusados, TLS verificado e erros sem detalhes do fornecedor.

Variáveis backend:

| Variável                                             | Regra                                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `IDENTITY_ENABLED`                                   | false por padrão; true exige ambiente isolado, AUTH/PERSISTENCE true, HTTP 3001, runtime correto e segredo próprio. |
| `IDENTITY_CHALLENGE_SECRET`                          | Pelo menos 48 bytes, independente do JWT; nunca EXPO_PUBLIC ou Git.                                                 |
| `IDENTITY_EMAIL_TRANSPORT`, `IDENTITY_SMS_TRANSPORT` | `disabled` ou `https`; padrão disabled.                                                                             |
| `IDENTITY_EMAIL_URL`, `IDENTITY_SMS_URL`             | Endpoint HTTPS aprovado, sem userinfo/query/fragmento.                                                              |
| `IDENTITY_EMAIL_TOKEN`, `IDENTITY_SMS_TOKEN`         | Credencial privada do relay, pelo menos 32 caracteres; nunca cliente/EXPO_PUBLIC.                                   |

Configuração incompleta/insegura falha antes da inicialização; transporte https não pode ser ligado com identidade desabilitada. Para desativar a capacidade depois de configurar relays, definir também **ambos os transportes como `disabled`** antes de reiniciar: mudar apenas `IDENTITY_ENABLED=false` com transporte https ainda ligado é recusado intencionalmente na inicialização. `apps/api/.env.example` contém somente comentários/placeholders. Nenhum fornecedor está contratado/configurado nesta execução.

Um relay pode adaptar e-mail a SES, Azure Communication Services ou SMTP de fornecedor aprovado, e SMS a Twilio, Sinch ou SNS, após avaliar cobertura brasileira, preço, consentimentos e tratamento de dados. **Não são adapters nativos desses fornecedores**. A integração real e entrega em caixas/aparelhos continuam pendentes; testes usam `RecordingDelivery` e fetch simulado, nunca produção fictícia.

## 10. Homologação no iPhone e Samsung

Após autorização e implantação da API isolada compatível:

1. Usar Expo Go compatível com SDK 58 e o bundle novo. Confirmar revisão `2.8-mobile-r1` na rota interna de desenvolvimento `/internal/diagnostics`; ela permanece fora da conta normal. Configurar apenas a URL pública da API no IPv4 LAN do Windows/porta 3001; celular não usa localhost.
2. Cadastrar contas de teste Cliente, Prestador e Ambos. Alternar escolhas antes de enviar; telefone e WhatsApp devem permanecer preenchidos. Consentimento só obrigatório no cadastro com Cliente. Confirmar payload/telefone E.164 com dados autorizados, sem logs de senha/PII.
3. Login/restore: cliente → cliente; prestador → painel com setup se vazio; ambos sem serviços → cliente; ambos com serviço ativo ou pausado → prestador. Perfil inativo não autoriza modo. Confirmar ausência de flash/loops.
4. Trocar manualmente para cliente e sincronizar/voltar entre telas: permanecer cliente. Logout e novo login devem reavaliar. Autenticar a partir de uma solicitação/deep link e confirmar retorno à intenção, sem contratação automática.
5. Lembrar-me ligado: fechar/reabrir restaura com rotação. Desligado: fechar o processo/reabrir solicita login. Logout offline persiste apenas revogação, nunca restaura a credencial; reconectar deve revogar. Trocar usuários sem dados residuais.
6. Sem fornecedor: recuperação/verificação apresentam indisponibilidade e nunca dizem que enviaram/verificaram. Com relay aprovado em testes: código chega somente ao destinatário autorizado; mensagem neutra não confirma conta inexistente.
7. Token de reset: senha/confirmar, token errado/expirado/repetido, reenviar/cooldown. Sucesso exige login com a nova senha; senha antiga/access/refresh anteriores devem falhar em outros aparelhos. Não fazer login automático.
8. Confirmar e-mail e SMS próprios; errado, outro usuário, finalidade diferente, cinco tentativas, quinze minutos, troca de contato e A→B→A. Voltar à conta deve mostrar estado correto. Sair/trocar usuário durante requisição não pode atualizar a outra conta.
9. Repetir serviços/áreas, catálogo, contratação consentida, aceite, cancelamento, conclusão, WhatsApp autorizado, avaliações protegidas de catorze dias e avisos internos, sem alterar os registros históricos existentes.
10. Acessibilidade, fontes ampliadas, telas pequenas, teclado, carregamento, erro, ausência de rede e saídas de tela nos dois sistemas. Testar cold start/kill real, não só recarregar JavaScript.

Nenhum iPhone, Samsung, SQL Server ou envio real foi testado nesta execução.

## 11. Implantação segura futura

1. Revisar código e todos os arquivos novos; publicação desta branch e aplicação no banco exigem autorizações próprias. Confirmar base/branch, backup recuperável do OMINI_TEST e baseline das sete migrations e dados existentes. Porta 1433 permanece fora de escopo.
2. Manter `IDENTITY_ENABLED=false` e transportes disabled durante implantação inicial. Blocos cadastro/entrada/sessão não dependem das tabelas novas. Os campos novos são relações, não colunas escalares em User: consultas antigas não passam a selecionar uma coluna inexistente antes da migration. Publicar a API compatível com registro V2 antes do aplicativo.
3. Somente após autorização, revisar/aplicar migration pelo runner restrito existente e executar GRANTs preparados com identidade DBA autorizada. Não usar reset/db push/seed, não editar `_prisma_migrations`, não dar privilégios administrativos ao runtime.
4. Validar em SQL nativo FKs/CHECKs/índices/trigger e collation, contagens/dados históricos, nenhum contato verificado por backfill, concorrência/rollback de consumo/reset e invalidação A→B→A. Conferir permissões mínimas e que `15433` realmente pertence à instância de testes.
5. Configurar chave própria e apenas os relays aprovados em arquivo de ambiente local isolado, sem sobrescrever `.env` principal. Ligar identidade em 3001/15433 com os guards intactos. Ensaiar falhas de fornecedor e revisão dos destinatários antes de permitir mensagens reais. Homologar retomada por lease, término por prazo/tentativas, limpeza do ciphertext e o contrato Idempotency-Key do relay.
6. Atualizar o app/bundle, executar checklist nos dois aparelhos e só então aceitar homologação desta fase. Não avançar para outra fase.

Comandos sem banco, no checkout Windows já atualizado e autorizado:

```powershell
Set-Location C:\projetos\omini
git branch --show-current
npm.cmd ci
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build:api
npm.cmd run prisma:validate -w @omini/api
npm.cmd run check:migrations -w @omini/api
npm.cmd run check:routes
npm.cmd run check:mobile-runtime
npm.cmd run check:secrets
npm.cmd run check:dependencies -w @omini/mobile
```

Não iniciar a API de testes, migrar ou enviar mensagens como parte dos comandos acima. Uma futura autorização deve especificar banco, portas, contas, destinatários e fornecedores. Reverter a flag não apaga tabelas, trigger ou recibos; não remover a estrutura após novos dados. Uma volta de binário deve ser ensaiada quanto ao trigger/permissões e ao cadastro V2, sem prometer rollback não comprovado.

## 12. Limitações e pendências

SQL real, aplicação de migration/grants, planos de execução, relay/fornecedores, entrega real, cold start físico e LGPD operacional permanecem pendentes. A gravação do pedido é durável; entrega final depende do relay e não há promessa de exactly-once. Não há rate limiter distribuído comercial. Sem verificação obrigatória automática, sem suporte a e-mails internacionais fora da política ASCII existente, sem endpoint novo de alteração de e-mail ou celular arbitrário de terceiros. A invalidação do e-mail fica preparada no trigger para a futura alteração coordenada com AuthCredential.

## 13. Status

**Código preparado, pendente de infraestrutura.** Domínio, contratos, persistência preparada, controllers e telas estão integrados e cobertos pela regressão local. Migration/GRANTs, entrega por fornecedor, consulta online de compatibilidade e homologação SQL/aparelhos permanecem pendentes. Não está homologado nem pronto para produção. Nenhuma dessas pendências autoriza uso da porta principal, fornecedor pago ou alteração irreversível.

A revisão final e seus achados estão em [Auditoria final](fase-2-8-auditoria-final.md). A primeira bateria da auditoria detectou assert genérico insuficiente ao adicionar a segunda constraint de tentativas; agora cada constraint é verificada pelo nome, sem enfraquecer a regressão.

## Inventário completo da entrega

70 arquivos novos ou modificados, incluindo os ainda não rastreados; nenhum arquivo foi preparado para commit.

| Caminho                                                                   | Finalidade                                                                                         |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `.github/workflows/quality.yml`                                           | Incluir a branch da Fase 2.8 no CI, sem ampliar permissões ou executar banco.                      |
| `apps/api/.env.example`                                                   | Documentar flags desabilitadas, isolamento e placeholders de transporte.                           |
| `apps/api/prisma/history/phase26.prisma.snapshot`                         | Congelar o schema anterior para validar as migrations históricas sem reescrevê-las.                |
| `apps/api/prisma/history/phase28-baseline-hashes.json`                    | Registrar os sete checksums históricos para proteção de integridade.                               |
| `apps/api/prisma/migrations/20261129000000_identity_access/migration.sql` | Preparar três tabelas, índices, constraints e trigger, restritos à porta 15433.                    |
| `apps/api/prisma/schema.prisma`                                           | Adicionar modelos de prova/recibo e relações, preservando provider sqlserver.                      |
| `apps/api/scripts/check-migrations.ts`                                    | Encadear a validação histórica e a nova validação incremental.                                     |
| `apps/api/scripts/identity-migration-validation.ts`                       | Verificar aditividade, invariantes históricos, trigger, isolamento e permissões.                   |
| `apps/api/scripts/test.ts`                                                | Isolar flags e transportes nos testes, sem herdar configurações reais de entrega.                  |
| `apps/api/src/auth/auth-rate.guard.ts`                                    | Estender limites Auth aos endpoints sensíveis de identidade.                                       |
| `apps/api/src/auth/auth.controller.ts`                                    | Documentar cadastro V2 e contato obrigatório nos três perfis.                                      |
| `apps/api/src/auth/auth.module.ts`                                        | Conectar controller, domínio, repositório Prisma, fila e adapter real.                             |
| `apps/api/src/auth/auth.repository.ts`                                    | Exigir resultado atômico da criação de sessão vinculada ao hash validado.                          |
| `apps/api/src/auth/auth.service.ts`                                       | Publicar capacidade privada e impedir login com hash antigo após reset concorrente.                |
| `apps/api/src/auth/auth.validation.ts`                                    | Validar cadastro V2, e-mail canônico e contato/consentimento preservando legado.                   |
| `apps/api/src/auth/identity-recovery.queue.ts`                            | Persistir destinatário cifrado antes de 202 e executar worker com retomada, leases e retentativas. |
| `apps/api/src/auth/identity-recovery.repository.ts`                       | Implementar outbox Prisma, UTC SQL, limite global, CAS de lease e finalização por proprietário.    |
| `apps/api/src/auth/identity.config.ts`                                    | Validar flag, chave própria, TLS/relay e runtime isolado 3001/15433.                               |
| `apps/api/src/auth/identity.controller.ts`                                | Expor rotas reais de recuperação e verificação com guards, no-store e Swagger.                     |
| `apps/api/src/auth/identity.delivery.ts`                                  | HTTPS com ACK positivo, TTL restante e Idempotency-Key estável para recuperação.                   |
| `apps/api/src/auth/identity.repository.ts`                                | Definir contratos de conta, prova, consumo e recibos.                                              |
| `apps/api/src/auth/identity.service.ts`                                   | Orquestrar provas HMAC, recuperação neutra, reset e verificação válida.                            |
| `apps/api/src/auth/identity.validation.ts`                                | Validar estritamente e-mail, token, senha, códigos e corpos vazios.                                |
| `apps/api/src/auth/prisma-auth.repository.ts`                             | Projetar existência de serviço próprio, privacidade e CAS de credenciais no login.                 |
| `apps/api/src/auth/prisma-identity.repository.ts`                         | Provas transacionais, reuso idempotente de prova e cancelamento atômico dos jobs no reset.         |
| `apps/api/src/config.ts`                                                  | Integrar validação de configuração de identidade.                                                  |
| `apps/api/src/configure-app.ts`                                           | Atualizar versão informativa OpenAPI para a fase.                                                  |
| `apps/api/src/http-error.filter.ts`                                       | Impedir cache de respostas de erro sensíveis.                                                      |
| `apps/api/test/identity-http.test.ts`                                     | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/identity-prisma.test.ts`                                   | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/identity-recovery-prisma.test.ts`                          | Exercitar os repositórios reais com ORM simulado: UTC, capacidade, CAS e reuso seguro de prova.    |
| `apps/api/test/identity-recovery.test.ts`                                 | Regressão de restart, rede/ACK, leases, cifra, logs, prazo, capacidade, reset e shutdown.          |
| `apps/api/test/identity-sql.test.ts`                                      | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/identity.test.ts`                                          | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/persistence.test.ts`                                       | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/protected-reviews-sql.test.ts`                             | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/quality-workflow.test.ts`                                  | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/support/identity-fixture.ts`                               | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/support/memory-auth.repository.ts`                         | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/support/memory-identity.repository.ts`                     | Cobertura HTTP/domínio/Prisma/SQL estático ou suporte de testes; preservar invariantes legados.    |
| `apps/api/test/support/memory-recovery.repository.ts`                     | Simular persistência e relógio compartilhados entre workers, exclusivamente nos testes.            |
| `apps/mobile/app/client/_layout.tsx`                                      | Aguardar restauração antes de avaliar autorização/redirecionamento.                                |
| `apps/mobile/app/forgot-password.tsx`                                     | Registrar rota de recuperação.                                                                     |
| `apps/mobile/app/index.tsx`                                               | Encaminhar a entrada autenticada apenas enquanto pendente na geração atual.                        |
| `apps/mobile/app/reset-password.tsx`                                      | Registrar rota de redefinição.                                                                     |
| `apps/mobile/app/verify-contact.tsx`                                      | Registrar rota privada de verificação.                                                             |
| `apps/mobile/src/auth/AuthForm.tsx`                                       | Três escolhas de perfil, contato comum, lembrar-me e preservação da intenção.                      |
| `apps/mobile/src/auth/IdentityScreens.tsx`                                | Implementar telas/estados de recuperação e verificação associados à identidade atual.              |
| `apps/mobile/src/auth/api.ts`                                             | Validar projeções opcionais e tratar erros de identidade/Retry-After com segurança.                |
| `apps/mobile/src/auth/entry.ts`                                           | Centralizar preferência inicial por perfil/serviços e intenções explícitas.                        |
| `apps/mobile/src/auth/identity-api.ts`                                    | Integrar endpoints reais, serialização de sessão e isolamento por geração.                         |
| `apps/mobile/src/auth/session-manager.ts`                                 | Controlar persistência opcional, entrada inicial e revogação offline existente.                    |
| `apps/mobile/src/components/Profile.tsx`                                  | Exibir estado privado de verificação e recarregar após alteração do contato.                       |
| `apps/mobile/src/contact/ContactForm.tsx`                                 | Reutilizar campos e separar consentimento do prestador exclusivo.                                  |
| `apps/mobile/src/contact/api.ts`                                          | Isolar operações por conta e geração, inclusive login repetido da mesma conta.                     |
| `apps/mobile/src/dev/runtime.ts`                                          | Identificar a revisão mobile 2.8-mobile-r1 apenas no diagnóstico interno.                          |
| `apps/mobile/src/mode.tsx`                                                | Manter escolha manual por sessão e priorizar intenção autorizada na entrada.                       |
| `apps/mobile/test/auth-api.test.ts`                                       | Cobertura de sessão, API, interface e navegação; doubles exclusivos dos testes.                    |
| `apps/mobile/test/auth-navigation.test.tsx`                               | Cobertura de sessão, API, interface e navegação; doubles exclusivos dos testes.                    |
| `apps/mobile/test/phase28-auth-ui.test.tsx`                               | Cobertura de sessão, API, interface e navegação; doubles exclusivos dos testes.                    |
| `apps/mobile/test/phase28-contact-isolation.test.ts`                      | Três regressões de instância antiga e operações enfileiradas após logout/login.                    |
| `apps/mobile/test/phase28-identity-api.test.ts`                           | Cobertura de sessão, API, interface e navegação; doubles exclusivos dos testes.                    |
| `apps/mobile/test/phase28-session-entry.test.ts`                          | Cobertura de sessão, API, interface e navegação; doubles exclusivos dos testes.                    |
| `apps/mobile/test/support/routes.ts`                                      | Cobertura de sessão, API, interface e navegação; doubles exclusivos dos testes.                    |
| `docs/fase-2-8-auditoria-final.md`                                        | Registrar achados por criticidade, correções, riscos e recomendação de homologação.                |
| `docs/fase-2-8-cadastro-recuperacao-verificacao.md`                       | Consolidar decisões, resultados, limitações e roteiro de homologação.                              |
| `docs/sql/identity-runtime-permissions.sql`                               | Preparar concessões mínimas específicas, nunca executadas nesta entrega.                           |
| `packages/shared/src/identity.ts`                                         | Compartilhar finalidades, status, prazos e normalização de e-mail.                                 |
| `packages/shared/src/index.ts`                                            | Exportar contratos e adições opcionais compatíveis ao AuthUser/cadastro.                           |
| `scripts/check-routes.mjs`                                                | Exigir as três novas rotas na verificação estática.                                                |
