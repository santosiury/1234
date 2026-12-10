# Fase 2.9 — catálogo multicategoria e conclusão

**Estado atual:** auditoria final com 14 arquivos. A seção final contém os resultados da nova execução; a tabela de 333/267 testes documenta somente a execução anterior. Sem autorização de publicação ou homologação funcional.

## Escopo e base da auditoria

- Branch isolada: `feature/fase-2-9-catalogo-conclusao`.
- Base: `96884875d48a939fff89def20f674be8c7d514bd`, da Fase 2.8.
- Roadmap consultado: [Issue #2](https://github.com/santosiury/1234/issues/2), seção “Fase 2.9 — correções do fluxo de serviços e catálogo”.
- Somente auditoria, testes de regressão e correções de falhas reproduzidas. Sem SQL, migrations, GRANTs, seeds, commit, push ou merge.
- A Fase 2.8 continua pendente de homologação SQL Server e em dispositivos. Esta entrega não substitui essa homologação.

## Diagnóstico anterior às correções

O catálogo concreto usa `EXISTS` correlacionado por prestador, sem multiplicar a linha externa por serviço. Categoria, serviços, usuário, perfil e área precisam estar ativos. Lista e contagem compartilham `catalogWhere`; a ordenação tem desempate por ID. A projeção pública não inclui credenciais nem contatos privados.

Há uma hipótese de falha a reproduzir: os `EXISTS` de categoria e texto são independentes, permitindo que o texto corresponda a um serviço de outra categoria do mesmo prestador. A semântica a verificar é: com categoria selecionada, texto em título/categoria deve corresponder a um serviço dessa categoria; o nome profissional continua sendo uma alternativa de busca. Sem categoria, pesquisar todos os serviços públicos ativos.

O fluxo atual de conclusão é `IN_PROGRESS` → `AWAITING_CONFIRMATION` pelo prestador; somente o cliente confirma para `COMPLETED` ou reabre, com motivo, para `IN_PROGRESS`. O mobile usa `allowedActions` da API. O critério adicional “Informar conclusão deve ficar disponível somente...” permanece indefinido e não será implementado por suposição.

Outra hipótese de segurança a reproduzir no fluxo: um adaptador de solicitações retido valida somente o ID da conta, diferentemente do isolamento por geração de login já utilizado em contatos na Fase 2.8. Uma ação antiga não deve ser enviada depois de sair e entrar novamente, mesmo na mesma conta.

## Falhas reproduzidas e correções mínimas

| Criticidade                            | Evidência na base                                                                                                                                                                                                                                 | Correção                                                                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Média — coerência do catálogo          | O teste HTTP encontrou o prestador ao buscar “portões” na categoria Elétrica, embora o serviço correspondente fosse exclusivamente de Pintura. O teste do SQL concreto também falhou por ausência de restrição de categoria no `EXISTS` textual.  | Acrescentar o ID de categoria, parametrizado, dentro do `EXISTS` que pesquisa título/nome da categoria. Manter o filtro por categoria externo, o nome profissional como alternativa e todos os demais filtros.                 |
| Média — isolamento de intenções mobile | Dois testes com `SessionManager` real e transporte mockado demonstraram que um `RequestsApi` antigo chegava ao HTTP após logout/login na mesma conta, inclusive depois de passar por outra conta. O ID sozinho não distingue entradas diferentes. | Capturar `entryRevision`, validar ID e geração antes/depois do HTTP e recriar o adaptador e os componentes de criação/lista/detalhes a cada entrada. Reutilizar o mecanismo existente da Fase 2.8; não modificar autenticação. |

A correção de categoria afeta somente consultas que combinam texto com categoria. Sem categoria, o texto continua pesquisando todos os serviços ativos. Se o texto corresponder ao nome profissional e houver um serviço ativo na categoria escolhida, o perfil continua elegível. Os detalhes e os cards continuam apresentando o conjunto público de serviços/categorias ativos do profissional; não restringimos o perfil a uma única especialidade.

Não houve substituição por JOIN externo, deduplicação posterior em JavaScript ou alteração do contrato HTTP. Lista e contagem continuam usando o mesmo predicado. O repositório em memória foi ajustado à mesma semântica para os testes HTTP; sua implementação não substitui a verificação do SQL concreto.

O isolamento adicional rejeita a operação antiga com `ACCOUNT_CHANGED` antes de enviar credenciais novas. Uma rotação de refresh token dentro da mesma entrada continua válida. O estado transitório de confirmação é descartado entre entradas; a recuperação explícita de solicitações pendentes no SecureStore e suas chaves idempotentes continuam cobertas pela suíte existente.

## Comportamentos corretos preservados

### Catálogo

- Um perfil com três categorias aparece em cada uma delas, uma única vez. Dois serviços na mesma categoria não duplicam item nem total.
- Serviço/categoria inativo não qualifica o perfil naquela categoria. Havendo outro serviço ativo na mesma categoria, o perfil permanece elegível.
- Usuário/perfil inativo ou ausência de área ativa excluem o prestador. Cidade e UF devem corresponder à mesma área ativa.
- SQL usa `Latin1_General_100_CI_AI`, parâmetros para valores e escape literal de `%`, `_`, `[` e `~`. O repositório em memória caracteriza maiúsculas/acentos dos exemplos; a collation real depende de homologação SQL Server.
- Ordenação por nome e ID, `OFFSET/FETCH`, total e limite de página preservados. Em dados estáveis, páginas não repetem prestadores. Alterações concorrentes entre consultas podem mudar total/posição, como já acontecia na base; não foi acrescentada uma transação de snapshot.
- Projeção pública contém apenas ID público, nome profissional, bio, serviços/categorias e áreas públicas. Nenhuma credencial, ID de conta, telefone ou WhatsApp foi acrescentado.
- Mobile reinicia a página ao trocar categoria, mantém filtros aplicados, descarta respostas atrasadas, atualiza ao retornar ao foco e permite navegar aos detalhes. Não foi necessária mudança no layout ou nas rotas do catálogo.

### “Informar conclusão”

| Estado                               | Prestador participante                           | Cliente participante                                |
| ------------------------------------ | ------------------------------------------------ | --------------------------------------------------- |
| `REQUESTED`                          | Aceitar/rejeitar; não informar conclusão         | Cancelar; não informar conclusão                    |
| `ACCEPTED`                           | Iniciar/cancelar; não informar conclusão         | Cancelar; não confirmar conclusão                   |
| `IN_PROGRESS`                        | Informar conclusão/cancelar                      | Cancelar; não informar conclusão                    |
| `AWAITING_CONFIRMATION`              | Aguardar ou cancelar; não confirmar pelo cliente | Confirmar conclusão, reabrir com motivo ou cancelar |
| `COMPLETED`, `CANCELLED`, `REJECTED` | Nenhuma transição nova                           | Nenhuma transição nova                              |

O botão é derivado de `allowedActions` retornado pelo servidor, oculto nos estados finais e desabilitado durante carregamento, erro de atualização ou envio. A confirmação abre um diálogo; abrir o diálogo não envia ação. O envio usa versão e chave estável; uma falha de rede mantém a mesma intenção para repetição explícita. Um conflito exige atualização.

A autorização usa o participante real e seu perfil ativo, não o modo visual. Uma conta com ambos os perfis, participante como prestador, continua sendo esse participante mesmo visualizando a rota de cliente. Não ganha permissão para confirmar pelo cliente. A API impede proposta pelo cliente (`403`) e acesso/ação de terceiro, inclusive outro prestador (`404`). Proposta fora de `IN_PROGRESS` retorna conflito.

O repositório concreto de solicitações mantém transação `Serializable`, atualização condicionada a ID/estado/versão, evento e recibo idempotente na mesma transação. A conclusão confirmada cria a janela protegida no repositório concreto. Os testes HTTP novos usam persistência em memória e emulam explicitamente essa janela/projeção; não executam trigger nem validam persistência SQL real. Os testes existentes do repositório Prisma e avaliações permanecem na regressão completa.

Proposta não preenche `completedAt` nem habilita avaliação. Reabertura limpa `completionProposedAt`, exige motivo e não conclui. Confirmação pelo cliente preserva o vínculo canônico de evento/versão/data e a elegibilidade de avaliações protegidas. Repetição com a mesma chave não cria evento extra; versão antiga ou payload diferente retorna conflito. Decisões concorrentes têm um vencedor e um evento novo.

O critério adicional de produto continua pendente. Não foram introduzidos prazo mínimo, pagamento, geolocalização, prova de execução, confirmação bilateral de cancelamento, novos estados ou novas permissões.

## Arquivos da entrega

Produção (cinco arquivos):

- `apps/api/src/marketplace/catalog-query.ts` — escopo da categoria no texto.
- `apps/mobile/src/requests/api.ts` — isolamento por geração da sessão.
- `apps/mobile/src/requests/access.tsx` — memoização por geração.
- `apps/mobile/src/requests/NewRequest.tsx` — reinício da criação entre entradas e proteção da finalização assíncrona por geração.
- `apps/mobile/src/requests/screens.tsx` — reinício de listas/detalhes entre entradas.

Testes e suporte:

- `apps/api/test/marketplace.test.ts` — HTTP multicategoria, combinações, visibilidade, paginação e privacidade.
- `apps/api/test/marketplace-sql.test.ts` — SQL parametrizado real, escopo de texto, igualdade do predicado de lista/contagem e ordenação.
- `apps/api/test/support/memory-marketplace.repository.ts` — alinhamento da semântica de busca do fixture.
- `apps/api/test/phase29-completion.test.ts` (novo) — participantes/estados, repetição, conflitos, reabertura, concorrência e vínculo com avaliações.
- `apps/mobile/test/marketplace-navigation.test.tsx` — três categorias, detalhes, troca de filtro/página, foco e resposta atrasada.
- `apps/mobile/test/requests-navigation.test.tsx` — matriz de sete estados × dois participantes, autoridade de `allowedActions`, confirmação/reenvio e alternância de modo.
- `apps/mobile/test/requests-session-isolation.test.ts` (novo) — nova entrada, troca de contas, fila após logout/login e refresh válido.
- Este documento (novo).

Configuração acrescentada na auditoria final:

- `.github/workflows/quality.yml` — incluir somente `feature/fase-2-9-catalogo-conclusao` no gatilho de push, preservando todas as etapas e permissões.

Não há alteração de DTO, endpoint, header de avaliações, esquema Prisma, permissões, migration, dependência, lockfile ou configuração nativa. Os componentes e rotas reais importam os arquivos corrigidos; a verificação de rotas/runtime confirma os caminhos ativos.

## Verificações da primeira implementação — execução anterior

Ambiente automatizado: Node.js 24.22.1 / npm 11.9.0. SDK/dependências permanecem idênticos à base (Expo 58.1.0).

| Verificação                              | Resultado                                         |
| ---------------------------------------- | ------------------------------------------------- |
| Caracterização/correção API direcionada  | 21 testes, 21 aprovados, zero falhas              |
| Suíte completa API                       | 333 testes aprovados, zero falhas                 |
| Suíte completa mobile                    | 267 testes aprovados, 25 suítes, zero falhas      |
| `npm test` na raiz                       | Aprovado: 600 testes no total, sem testes pulados |
| `npm run typecheck`                      | Aprovado nos três workspaces                      |
| `npm run lint`                           | Aprovado                                          |
| `npm run build:api`                      | Aprovado, sem iniciar servidor                    |
| `npm run check:routes`                   | 42 arquivos de rotas, aprovado                    |
| `npm run check:mobile-runtime`           | Aprovado; somente análise offline de fonte/rotas  |
| `npm run check:secrets`                  | Aprovado, incluindo arquivos novos não ignorados  |
| `npm run prisma:validate -w @omini/api`  | Aprovado, 18 modelos via WASM                     |
| `npm run check:migrations -w @omini/api` | Aprovado, somente leitura/análise estática        |
| `git diff --check`                       | Aprovado                                          |
| Export Metro/Hermes iOS                  | Aprovado offline, bundle gerado                   |
| Export Metro/Hermes Android              | Aprovado offline, bundle gerado                   |

As falhas iniciais de caracterização reproduziram os dois problemas descritos acima e foram resolvidas. Durante a escrita dos testes também foram corrigidos fixtures/assertivas: ativação de perfil simulada no fixture, projeção de elegibilidade de avaliações em memória, import estático para Jest, navegação com URL e seleção do botão de reenvio do diálogo. Nenhum teste existente foi removido, desativado ou teve timeout aumentado.

Os exports adicionais foram gerados com `EXPO_NO_DOTENV=1 EXPO_OFFLINE=1 CI=1`, usando `npm run export:ios -w @omini/mobile -- --output-dir /tmp/omini29-export-ios` e o equivalente `export:android` em `/tmp/omini29-export-android`. Ambos terminaram com código zero e bundle Hermes de aproximadamente 2,9 MB; os artefatos ficam fora do Git. Export não é compilação nativa nem teste em dispositivo. O diagnóstico interno ainda usa o rótulo da base `2.8-mobile-r1`; conferir também branch, diff e fingerprint de fontes, sem assumir que o rótulo identifica um bundle novo.

Foram acrescentados seis testes API e 25 casos mobile em relação à base: 31 casos novos, além das assertivas ampliadas nos testes existentes. Os comandos obrigatórios acima não fazem consultas SQL; o verificador de migrations lê arquivos e usa a representação Prisma.

## Segurança, limites e pendências

- Schema, oito migrations históricas, scripts SQL de permissões, contratos compartilhados, TLS Prisma, autenticação, contatos, avaliações e backend de solicitações foram comparados com a base e estão inalterados.
- `provider = "sqlserver"` e `migration_lock.toml` com `provider = "mssql"` preservados. Nenhuma nova migration necessária.
- Sem arquivo `.env` real modificado, credencial publicada, novo SDK, permissão nativa ou coleta de dados. Revisão de privacidade não identificou nova exposição nos fluxos alterados.
- O diagnóstico permanece na rota interna existente; não houve alteração visual, push remoto ou redução da janela de avaliações de 14 dias.
- Testes de API usam HTTP local, controllers/guards/services reais e repositórios em memória. Testes do repositório concreto inspecionam consultas/projeções com Prisma mockado. Testes mobile executam componentes e Expo Router reais com transporte/SecureStore simulados. Isso não é um teste ponta a ponta contra SQL Server nem prova de execução no aparelho.
- Não foi acessado SQL Server em qualquer porta, nem executado SQL, migration, GRANT ou seed. A API de produção não foi iniciada.
- Não houve commit, push ou merge. O HEAD permanece na base; arquivos locais novos e modificados fazem parte da entrega para revisão.
- Fase 2.8 ainda exige backup, restauração comprovada, homologação SQL de sua migration e fornecedores de recuperação/verificação. Não presumir esses pontos resolvidos por esta entrega.
- Pendências transversais de exclusão de conta, moderação, App Privacy e validações nativas de loja continuam no roadmap e não foram implementadas aqui.
- iPhone, Samsung, negociação TLS real, comportamento físico do SecureStore, teclados, gestos e compilação nativa de release não foram homologados neste ambiente.

## Roteiro de homologação controlada — iPhone e Samsung

Pré-condições: revisão arquitetural desta entrega; disponibilização do código autorizada separadamente; conclusão dos pré-requisitos da Fase 2.8; autorização separada para qualquer acesso ao SQL de testes. Destino reservado: **`127.0.0.1:15433/OminiDB`**. Porta 1433 proibida. Não há comando SQL ou migration neste roteiro.

Depois de o código estar disponível e de o ambiente de homologação estar autorizado/configurado, no PowerShell:

```powershell
Set-Location C:\projetos\omini
git branch --show-current
git status --short
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run check:routes
npm.cmd run check:mobile-runtime
npm.cmd run dev:mobile -- --clear
```

Não executar `git pull` desta entrega agora: ela ainda não foi publicada. O endereço mobile da API já configurado deve ser o IP da rede local do Windows, nunca `localhost` no telefone, sem imprimir valores privados de ambiente. Iniciar a API de homologação somente depois da autorização e da conferência do destino de testes.

Executar e registrar evidências separadas em iPhone e Samsung:

1. Usar contas de teste Cliente, Prestador e Ambos. Confirmar login, recuperação/verificação com fornecedores de teste, sessão opcional e alternância manual da Fase 2.8.
2. Cadastrar pelo fluxo existente três serviços ativos em categorias distintas e mais um na primeira categoria; manter uma cidade atendida ativa. Não usar seed nem SQL manual.
3. Buscar cada categoria: um card e total sem duplicação. Abrir perfil e conferir os serviços/categorias e dados públicos.
4. Buscar título de uma especialidade com outra categoria selecionada: sem resultado indevido; buscar nome do profissional na categoria correta continua encontrando.
5. Combinar cidade/UF/texto, caixa e acentos. Pesquisar `%`, `_`, `[` e `~` como texto literal. Conferir vazio/erro sem fallback demonstrativo.
6. Preparar mais de uma página de prestadores de teste, conferir ordem/desempate, avanço/retorno e troca de categoria na página 2 retornando à página 1.
7. Pausar/reativar serviço pelo cadastro existente. Voltar à busca e verificar atualização no foco; repetir com a última especialidade ativa e com área inativa.
8. Sob rede lenta, trocar categoria durante carregamento. Resposta antiga não pode substituir a categoria nova. Interromper rede, tentar novamente e conferir estados de erro/carregamento.
9. Cliente cria solicitação; prestador em `REQUESTED` e `ACCEPTED` não vê “Informar conclusão”. Depois de iniciar, o prestador vê o botão e o cliente não.
10. Abrir e fechar o diálogo de conclusão sem enviar. Confirmar uma vez; conferir `AWAITING_CONFIRMATION`, histórico, ausência de `completedAt` e de avaliação prematura.
11. Cliente reabre com motivo, prestador informa novamente e cliente confirma. Conferir conclusão e elegibilidade protegida de 14 dias; não considerar agregados pequenos como erro de publicação.
12. Simular falha de resposta/repetição e ações simultâneas em dois aparelhos. Conferir uma transição/evento, conflitos de versão, atualização e ausência de submissão automática.
13. Conta Ambos: alternar modo visual e abrir solicitação da qual participa como prestador. Não ganhar permissão para confirmar pelo cliente. Conta terceira não pode consultar nem alterar.
14. Sair/entrar na mesma conta e alternar A→B→A com uma confirmação antiga pendente. Ela não pode ser reenviada na nova entrada. Conferir também refresh normal, logout offline e retomada explícita de rascunhos.
15. Repetir cancelamentos unilaterais nos estados permitidos, conferir motivos/contexto/confirmação, histórico e bloqueio de contato/avaliações após cancelamento. Revalidar avaliações históricas e anonimato sem alterar a janela aprovada.

## Parecer da primeira implementação — anterior à auditoria final

**Apto para revisão arquitetural e preparação de homologação controlada da Fase 2.9.** A suíte automatizada e as verificações obrigatórias passaram; não foi identificada regressão nos fluxos preservados. A execução real conectada permanece condicionada à autorização específica e aos pré-requisitos de homologação da Fase 2.8, incluindo backup/restauração e schema correto no banco de testes.

A regra adicional do botão permanece bloqueada por definição de produto. Nenhum resultado automatizado constitui homologação no SQL Server, iPhone ou Samsung. A entrega contém 13 arquivos (dez modificados e três novos), sem publicação.

## Auditoria arquitetural final — 1º de dezembro de 2026

### Escopo efetivamente revisado

A branch e o HEAD continuam sendo `feature/fase-2-9-catalogo-conclusao` / `96884875d48a939fff89def20f674be8c7d514bd`. Foram inspecionados os dez arquivos modificados e os três arquivos novos da implementação, inclusive o conteúdo completo dos novos testes e deste relatório. O diff foi comparado com a base, além da revisão dos controllers, módulos, serviço, repositório Prisma, validação e contratos compartilhados usados pelas rotas reais.

As contagens de 333 testes API e 267 mobile na seção anterior pertencem à execução da primeira implementação. Não foram reutilizadas como aprovação desta auditoria. Os resultados da nova execução estão registrados separadamente abaixo.

### Achados e correções desta auditoria

| Criticidade                  | Achado                                                                                                                                                                                                                                                             | Tratamento                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Média, corrigido             | Após o HTTP bem-sucedido, `CreateForm` e `RecoverCreation` aguardavam a limpeza do journal no SecureStore e depois conferiam somente o ID da conta. Um logout/login na mesma conta durante essa espera podia produzir feedback de sucesso de uma entrada anterior. | Reproduzido com armazenamento bloqueado por uma Promise: o teste encontrou “Solicitação enviada” indevidamente na sessão nova. A finalização agora confere ID e `entryRevision` depois da espera; o descarte assíncrono usa a mesma condição antes de navegar. Há regressão para criação e recuperação. A reprodução comprovou feedback indevido; não comprovou envio de um novo POST ou exposição a outro usuário. |
| Média operacional, corrigido | `quality.yml` tinha `pull_request`, mas não incluía a branch da Fase 2.9 em `push.branches`. Um push isolado sem PR não iniciaria a pipeline de qualidade.                                                                                                         | Acrescentada uma única linha com o nome exato da branch. Nenhuma etapa, versão de action, permissão ou verificação foi removida. Conferência estática confirma que retirar essa linha produz exatamente o workflow da base.                                                                                                                                                                                         |
| Baixa, cobertura reforçada   | Os quatro casos do teste de isolamento inicial não cobriam diretamente toda a matriz pedida: restauração, sessão expirada, troca direta de conta, intenção preservada durante refresh e finalização do armazenamento.                                              | O arquivo de isolamento passou a ter 13 casos, com manager real e transportes simulados. A navegação ganhou dois casos de finalização atrasada e um de duplo toque.                                                                                                                                                                                                                                                 |
| Baixa, evidência reforçada   | A semântica de categoria estava correta após a correção inicial, mas faltava uma assertiva positiva específica para o nome da categoria selecionada e evidência explícita de operações em lote.                                                                    | Acrescentadas buscas positivas por nome da categoria; contagem/lista compartilham predicado e parâmetros. Testes verificam duas consultas raw e uma projeção em lote para página não vazia, sem projeção para página vazia.                                                                                                                                                                                         |

Não foi necessário alterar novamente o SQL de produção do catálogo. Não foi identificada falha nova na máquina de estados ou autorização de conclusão. A revisão não introduziu refatoração ampla, novo contrato, estado, regra comercial, migration ou dependência.

A entrega final tem **14 arquivos: 11 modificados e três novos**. O arquivo adicional aos 13 originais é exclusivamente o workflow, justificado acima. A lista completa permanece na seção “Arquivos da entrega”, agora com esse arquivo de configuração.

### Evidências de catálogo, contratos e desempenho

- Texto em título/nome da categoria e `categoryId` pertencem ao mesmo serviço ativo; nome profissional permanece alternativa, condicionado à existência de serviço ativo na categoria escolhida.
- Testes HTTP exercitam categorias selecionadas, nome profissional, nome de categoria, texto sem categoria, cidade e UF; cobrem três categorias, dois serviços na mesma categoria, inativação, paginação, total único, caracteres literais e projeção privada ausente.
- A consulta concreta continua usando `Prisma.sql`, parâmetros e `EXISTS`, com collation CI/AI e escape de LIKE. Não há concatenação de valores como código SQL nem JOIN externo que multiplique perfis.
- `COUNT` e lista têm exatamente o mesmo `WHERE` e os mesmos parâmetros, exceto os limites da página. Ordenação mantém nome CI/AI e ID como desempate; a projeção ORM restaura a ordem dos IDs.
- Não foi acrescentada operação de banco ao caminho de listagem: continuam duas chamadas raw e, quando necessário, uma chamada `findMany` em lote. Relações internas do Prisma podem gerar suas próprias consultas; os testes não são uma medição de round trips SQL reais.
- LIKE com `%termo%`, collation explícita e consultas separadas já existiam. Não há evidência estática de uma regressão significativa de desempenho causada pela restrição adicional, mas plano, índices usados, latência e concorrência reais continuam pendentes de SQL Server. Não se declara benchmark aprovado.
- `MarketplaceModule` continua ligando os controllers e o serviço ao `PrismaMarketplaceRepository`. O catálogo mobile usa `CatalogApi` nas rotas reais; os testes de navegação executam essas telas. A API HTTP é testada com Nest real e repositório em memória; isso não substitui ponta a ponta com o banco.

### Matriz de isolamento entre sessões

| Cenário                             | Evidência automatizada / comportamento                                                                                                                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logout/login na mesma conta         | Adaptador retido é rejeitado por geração, sem HTTP.                                                                                                                                                                                               |
| Conta diferente e A→B→A             | Conta e geração são verificadas; todos os métodos retidos são recusados antes do transporte.                                                                                                                                                      |
| Refresh legítimo                    | Mantém geração, payload e chave idempotente da criação; somente credenciais rotacionam.                                                                                                                                                           |
| Sessão expirada                     | Falha de refresh expira a sessão, limpa a credencial persistida e não permite reviver o adaptador após novo login.                                                                                                                                |
| Reinício e “Lembrar-me”             | Novo manager restaura somente quando existe credencial de refresh persistida. Sem lembrar, inicia guest. Adaptador prematuro não ganha autorização por restauração posterior. É simulação de reinício de runtime, não encerramento físico do app. |
| Solicitação pendente durante logout | A fila single-writer mantém a operação já em voo no contexto anterior; logout/login aguardam sua conclusão. Trabalho antigo enfileirado depois da troca é recusado.                                                                               |
| Resposta HTTP atrasada              | Não passa a usar credenciais da nova entrada: a troca aguarda o HTTP anterior. A espera adicional no SecureStore é protegida separadamente por geração antes de feedback/navegação.                                                               |
| Duplo toque                         | Teste de interface bloqueia a criação por Promise e toca duas vezes: uma chamada, um POST e a mesma chave.                                                                                                                                        |
| Perfil cliente/prestador            | Ativação de perfil e sync não mudam a geração. O modo visual não altera o participante real nem concede autorização.                                                                                                                              |
| Deep link                           | As regressões existentes preservam a intenção de rota através do login e exigem confirmação explícita antes de criar. Links não transportam tokens.                                                                                               |
| Objetos/adaptadores antigos         | Guardas no transporte, memoização por geração e chaves de componentes impedem reutilização transitória na entrada nova.                                                                                                                           |
| Logout offline                      | Bloqueia solicitações e mantém apenas a intenção preexistente de revogação no armazenamento seguro.                                                                                                                                               |

`entryRevision` é um contador controlado pelo `SessionManager`, incrementado na entrada/restauração. Não vem de parâmetro de rota, formulário, perfil ou payload HTTP; não muda por sync/refresh ou alternância manual. É uma defesa no cliente, não substitui JWT, revogação e autorização do servidor. Não se persiste a geração nem qualquer token/PII adicional.

Uma operação já autorizada e recebida pelo servidor pode concluir antes do logout: não se promete desfazê-la. O journal de criação continua isolado por dono e pode ser recuperado explicitamente após nova autenticação; a chave estável identifica a operação de negócio, não autoriza um adaptador de sessão antigo. Não há reenvio automático após login. Exigir o descarte incondicional desse journal alteraria a recuperação de envio incerto aprovada anteriormente e poderia gerar duplicação.

### Conclusão, cancelamentos e avaliações

As regras e os arquivos do backend de solicitações, contratos compartilhados, contatos e avaliações permanecem idênticos à base. A proposta continua exclusiva do prestador participante em `IN_PROGRESS`. Confirmação e reabertura continuam exclusivas do cliente participante, sem permissões por modo visual.

Os testes caracterizam os sete estados, terceiro com perfil de prestador, idempotência, versão antiga, payload divergente, concorrência, histórico e reabertura. O repositório concreto usa `Serializable`, CAS por estado/versão e evento/recibo na mesma transação. A janela de avaliação nasce da confirmação canônica e continua sendo de 14 dias; não houve incorporação da branch de sete dias ou de push remoto.

A frase adicional “Informar conclusão deve ficar disponível somente...” permanece sem definição. A publicação desta correção não cria uma nova condição para esse botão.

### Nova execução das verificações

Nova execução local concluída: **334 testes API e 279 mobile (25 suítes), total de 613**, sem falhas ou testes pulados. A execução anterior tinha 600 testes; esta auditoria acrescentou um teste API e 12 casos mobile. Os testes não foram desabilitados e nenhum timeout foi aumentado. A primeira execução de lint desta auditoria apontou um alias de `this` no novo fixture de observação. O teste foi ajustado para inspecionar o contexto registrado pelo spy de Jest, mantendo a implementação real de `subscribe`; a regra não foi desativada. Typecheck e lint foram repetidos.

| Nova verificação                         | Resultado desta auditoria                                                                     |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| `npm test` (API + mobile)                | 613 aprovados: 334 API + 279 mobile; exit 0                                                   |
| `npm run typecheck`                      | Aprovado nos três workspaces, repetido após ajuste do fixture                                 |
| `npm run lint`                           | Aprovado após corrigir o fixture, sem suprimir regra                                          |
| `npm run build:api`                      | Aprovado; servidor não iniciado                                                               |
| `npm run prisma:validate -w @omini/api`  | Aprovado via WASM, 18 modelos                                                                 |
| `npm run check:migrations -w @omini/api` | Aprovado, somente leitura e verificações estáticas                                            |
| `npm run check:routes`                   | 42 rotas, aprovado                                                                            |
| `npm run check:mobile-runtime`           | Aprovado, inspeção offline das rotas/componentes                                              |
| `npm run check:secrets`                  | Aprovado                                                                                      |
| `git diff --check`                       | Aprovado                                                                                      |
| Integridade do diff e workflow           | 14 arquivos; base/áreas protegidas preservadas; workflow difere somente pela branch adicional |
| Novo export iOS                          | Aprovado offline, exit 0, bundle Hermes de 2,9 MB                                             |
| Novo export Android                      | Aprovado offline, exit 0, bundle Hermes de 2,9 MB                                             |

Os exports desta auditoria foram refeitos após a correção adicional, usando `EXPO_NO_DOTENV=1 EXPO_OFFLINE=1 CI=1` e os scripts existentes `export:ios` / `export:android`, com saída em `/tmp/omini29-audit-export-ios` e `/tmp/omini29-audit-export-android`. Não leram `.env`, não acessaram a API ou o SQL Server e não alteraram dependências. Continuam sendo bundles, não builds nativos ou testes físicos.

### Segurança residual e decisão de publicação

A comparação com a base preserva schema, oito migrations, scripts de permissões, TLS Prisma, autenticação/recuperação/verificação, armazenamento de sessão, contatos e avaliações. Não há nova coleta de dados, token no deep link, SDK, permissão nativa, log de credenciais, alteração de HTTPS ou persistência adicional. O workflow mantém somente `contents: read` e não contém etapas de migrations, SQL, seeds ou GRANTs. `npm ci` gera o Prisma Client sem acesso ao banco; testes usam o runner isolado e mocks.

Não foram resolvidas nem declaradas resolvidas as pendências App Store/LGPD da Issue #2: exclusão da conta, moderação de UGC, política pública, App Privacy, manifests, ATS de produção e permissões/purpose strings do build nativo. O registro de vulnerabilidades da Fase 2.8 continua válido como pendência (relatório anterior: 8 alertas altos, 28 moderados, nenhum crítico); não é um novo `npm audit` desta execução. Lockfile e dependências não foram alterados. Alertas altos existentes exigem tratamento/aceitação fundamentada antes de produção, não aprovação automática para loja.

Esta auditoria não acessou SQL Server em nenhuma porta. Não executou SQL, migrations, GRANTs ou seeds, não alterou `.env`, não iniciou API de produção e não fez commit, push ou merge. Homologação futura continua restrita a `127.0.0.1:15433/OminiDB`, com autorização separada, backup/restauração e pré-requisitos da Fase 2.8.

O roteiro de iPhone/Samsung acima continua aplicável. Acrescentar, em ambos: interromper o app durante envio incerto, reabrir com lembrar ligado/desligado, sair/entrar enquanto houver resposta ou operação de Keychain/Keystore pendente, confirmar ausência de mensagem/navegação antiga, conferir a retomada explícita pela mesma chave e repetir offline. APIs de fornecedor, SQL/TLS, ciclo de vida físico, SecureStore nativo, teclado, gestos e performance não foram homologados por mocks ou exports.

**Decisão técnica: apto para publicação isolada na branch `feature/fase-2-9-catalogo-conclusao`, após aprovação do responsável.** Os problemas comprovados foram corrigidos e a regressão local passou; os riscos residuais descritos não autorizam acesso ao banco nem lançamento público. Ainda não houve publicação, CI remoto ou homologação funcional. Não realizar merge; não iniciar a Fase 3.0.

## Integração com a UX da Fase 2.8 (2026-12-09)

A branch da Fase 2.8 (`0c99994`, com busca unificada do cliente, serviços agrupados, cidades múltiplas e detalhe de solicitação repaginado) foi incorporada a esta branch por merge, sem rebase nem reescrita de histórico.

- **Conflitos resolvidos:** o isolamento por geração da sessão existia nas duas branches (`requests/api.ts`, `NewRequest.tsx`); manteve-se uma única verificação antes e depois do HTTP e a confirmação de feedback com geração. Na fixture de navegação, os nomes `categoryRows`/`availableCategories` foram unificados e o endpoint de categorias continua devolvendo somente categorias ativas.
- **Regressão encontrada e corrigida:** a tela unificada de resultados (`/catalog/results`) não recarregava ao voltar do perfil. Ela agora refaz a primeira página ao recuperar o foco, mantendo a lista visível durante a atualização, para que um profissional que ficou indisponível não permaneça na tela.
- **Testes da 2.9 adaptados à navegação atual:** os quatro testes de catálogo usam `/catalog/results` e os chips de categoria em vez de `/client/search`/`/client/categories` e da paginação antiga; continuam verificando multicategoria sem duplicidade, reinício da paginação com filtros combinados, recarga ao retornar e descarte de resposta atrasada. O texto de confirmação de envio passou a ser "Solicitação enviada!".
- **Verificação:** API 350 testes, mobile 316 testes em 29 suítes, typecheck e lint aprovados; bundles Android/iOS gerados pelo Metro local. Sem SQL, migration ou alteração de ambiente.
- **Pendências inalteradas:** homologação em aparelho e banco de testes desta fase; regra completa de "Informar conclusão" ainda indefinida pelo responsável.

## Decisão sobre "Informar conclusão" (2026-12-09)

O critério adicional que estava incompleto no roadmap ("deve ficar disponível somente...") foi **descartado pelo responsável**. Permanece a regra atual, já coberta pelos testes: o prestador participante informa a conclusão somente em `IN_PROGRESS`; o cliente confirma ou reabre com motivo em `AWAITING_CONFIRMATION`; ambos podem cancelar nos estados não finais conforme a matriz acima.

## Homologação (2026-12-09)

Roteiro aprovado em aparelho pelo responsável: multicategoria, texto restrito à categoria, serviço desativado com recarga ao voltar do perfil, isolamento ao sair/entrar com formulário aberto e telas da 2.8 integradas. Conferência somente leitura no SQL Server de homologação: 16 solicitações e 67 eventos sem violações de transição, ator, datas, cancelamento ou avaliações; nenhuma solicitação criada no teste de isolamento; 21 serviços sem duplicidade e nenhum ativo em categoria inativa. Não houve prestador com três categorias nos dados de homologação (máximo de duas); o caso de três é coberto pelos testes automatizados.
