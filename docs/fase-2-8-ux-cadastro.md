# Fase 2.8 — UX de cadastro, serviços e solicitações

Implementação incremental na branch `feature/fase-2-8-cadastro-recuperacao-verificacao`, a partir de `96884875d48a939fff89def20f674be8c7d514bd`. Não incorpora a Fase 2.9. Não foi publicada nesta tarefa. Os testes descritos aqui utilizam repositórios em memória e transações Prisma simuladas; nenhum banco foi acessado. Não há alteração de schema, migration, permissão SQL, dependência ou arquivo de ambiente.

## A — Autenticação

- E-mail de login com hints de username; senha com `current-password`/`password`. Cadastro e recuperação usam `new-password`/`newPassword`. Quem oferece salvar e recuperar credenciais é o sistema operacional e seu gerenciador, conforme configuração e suporte. Nenhuma senha é gravada pelo aplicativo. Os hints não garantem o aviso de salvamento, especialmente no Expo Go; não foram inventados domínios associados nem integrações de produção não configuradas.
- Senha nova de 8 a 128 caracteres, sem composição obrigatória, no cadastro e na redefinição. A confirmação existe somente na interface e não integra o payload. Cada olho tem estado independente, rótulo acessível e alvo mínimo de 44 pontos; alternar não modifica o valor.
- Argon2id, limites de tentativas, rotação/revogação de refresh tokens, SecureStore, sessão opcional e respostas neutras de cadastro/recuperação foram preservados. O login aceita as credenciais antigas sem submetê-las à política de criação de senhas.
- Comparação contra termos triviais e corpus local de hashes SHA-256 de senhas comuns. Normalização NFKC, trim e lowercase são usados **somente na comparação de bloqueio**; o valor original continua sendo a credencial entregue ao Argon2id. Esses hashes são de uma lista pública, não de usuários. Não há consulta externa com a senha.
- Após login explícito, prestador ativo sem serviços recebe “Vamos preparar seu perfil profissional?”. Pode abrir diretamente o cadastro ou configurar mais tarde no painel. Contas com ambos os perfis conservam a alternância. Não substitui intenções autenticadas/deep links; não reaparece ao navegar de volta ao painel na mesma entrada. Restauração de sessão segue o caminho existente. Projeção antiga sem `hasProviderServices` não é interpretada como ausência de serviços.
- Recuperação e verificação reutilizam a infraestrutura anterior. Transportes de e-mail/SMS continuam desabilitados; não houve envio real nem mensagem que afirme entrega.

### Risco da senha de oito caracteres

O mínimo aprovado para este MVP fica abaixo dos 15 caracteres recomendados pelo NIST SP 800-63B-4 para senha como fator único. O limite de oito não equivale a essa recomendação. Argon2id, rate limiting, bloqueio local de senhas comuns, sessões curtas e rotação/revogação reduzem riscos, mas não tornam senhas curtas igualmente resistentes. Recomendar frases longas e exclusivas; planejar MFA e revisão do mínimo em entrega própria.

O corpus é finito: 2.087 hashes de entradas de pelo menos oito caracteres da lista pública SecLists 10k. Não é uma base completa de senhas comprometidas nem prova de ausência em vazamentos. Deve ser atualizado por revisão de código, sem coletar credenciais dos usuários.

Fonte: `danielmiessler/SecLists`, `Passwords/Common-Credentials/10k-most-common.txt`, commit `913b327317496d062bcc7cace524aaad8a693be2`. SHA-256 do arquivo original: `68782d6a4a19a4768d5f15dd66bd534e7a33055cc755411e33f16d18c50fdcce`. Licença em [licenses/seclists.txt](licenses/seclists.txt).

## B — Serviços, municípios e teclado

### Serviços

Fluxo de criação: **Categoria → Serviços → Descrições → Salvar**. As categorias vêm da API; as sugestões locais apenas oferecem especialidades associadas aos slugs existentes. Não criam novas categorias ou serviços automaticamente. Checkboxes permitem múltiplas escolhas e categorias. As descrições vêm preenchidas, podem ser editadas/apagadas individualmente e permanecem ao voltar. “Outro serviço” atende categorias sem mapeamento. Rascunhos manuais são preservados por categoria; antes de revisar é necessário adicioná-los à seleção ou limpá-los explicitamente.

Endpoint aditivo autenticado: `POST /api/provider/me/services/batch`.

```json
{
  "services": [
    {
      "categoryId": "UUID da categoria ativa retornada pela API",
      "title": "Eletricista residencial",
      "description": "Descrição personalizada e opcional"
    }
  ]
}
```

Resposta HTTP 201: `{ "items": [ProviderServiceRecord], "created": 1, "existing": 0 }`. Validação estrita, 1–50 itens, categorias ativas, perfil proprietário e limite existente de 50 serviços totais por prestador. Cada item vira um registro independente; edição e ativação posteriores usam os contratos anteriores.

A operação inteira usa transação Prisma `Serializable`. Falha de qualquer criação reverte o lote. A chave natural de reconciliação é prestador + categoria + título normalizado (trim, case e acentos); repetir retorna o registro existente sem sobrescrever descrição ou reativar serviços pausados. Isso não cria um recibo persistente de idempotência: renomear um registro muda essa chave, e títulos equivalentes são intencionalmente tratados como o mesmo serviço. Em concorrência, os controles e índices existentes continuam válidos; conflito serializável exige repetir/revisar, nunca gravação parcial.

O botão bloqueia duplo toque. Em resposta perdida/falha de rede/5xx, o formulário mantém o snapshot enviado e bloqueia a edição até repetir a conferência do mesmo lote. Se o primeiro envio foi confirmado no servidor, a repetição reconcilia sem duplicar. Se o aplicativo for encerrado, consultar a lista no próximo acesso; o rascunho de serviços é local à tela, não uma fila persistente. Ao sair com alterações há confirmação de descarte. Adaptadores e feedback de solicitações/lotes verificam também a geração da sessão, impedindo reutilização por outra conta ou novo login da mesma conta.

### Municípios

Catálogo offline de 5.571 municípios, códigos de sete dígitos, 27 UFs, sem consultas por tecla. Pesquisa a partir de duas letras, sem acentos e sem distinção de caixa, até oito sugestões por padrão. O resultado exibe cidade e UF para diferenciar homônimos. Texto digitado invalida a seleção anterior; somente tocar numa sugestão confirma o município. A UF é automática. Alterar município limpa a escolha; falha da fonte não aceita texto livre.

O app envia opcionalmente `municipalityCode` junto de `city` e `state` nos contratos de áreas. A API verifica o código contra o catálogo, rejeita pares inconsistentes, canonicaliza os nomes e **remove o código antes da persistência**. Não existe coluna nova. Clientes antigos sem código e registros legados continuam compatíveis; não houve correção em massa de áreas antigas. Um registro legado não encontrado pode ser mantido sem renomeá-lo; escolher outro município exige seleção válida.

Os códigos são do IBGE, distribuídos no catálogo público `kelvins/municipios-brasileiros` (`csv/municipios.csv`), commit `975a51d6f2e7a9ee22a734a42ebd624263812f0c`. SHA-256 do CSV original: `22bd03d004361329f69ddfa3f6c99cd53012aa53972a172e10b141288ad0b1fe`. Acesso direto ao endpoint do IBGE foi bloqueado por HTTP 403 neste ambiente; portanto não se afirma comparação online com a versão mais recente do IBGE. Foram conferidos unicidade dos códigos, cobertura das UFs e prefixos correspondentes. Validar a atualização oficial antes de produção. Licença do distribuidor em [licenses/municipios-brasileiros.txt](licenses/municipios-brasileiros.txt).

### Teclado

`KeyboardScroll` é o responsável único pelo ajuste de teclado em telas e diálogos: `KeyboardAvoidingView`, rolagem até o campo focado, atualização após abertura do teclado e taps tratados durante edição. Insets automáticos de teclado do ScrollView ficam desligados para não somar dois ajustes. O `ScreenContainer` preserva safe area; `OminiInput` informa o foco inclusive em multiline. Cadastro, conta, recuperação, serviços, áreas, solicitações e avaliações reutilizam esses componentes. Android declara `softwareKeyboardLayoutMode: resize`, aplicado pela configuração nativa; Expo Go possui seu próprio container, que precisa de teste físico. Não há margens especiais por dispositivo.

## C — Solicitações e avaliações

Após envio confirmado, a lista exibe **“Solicitação enviada!”** e a explicação de acompanhamento. **“Ver solicitação”** abre o ID recém-criado. **“Entendi”** apenas remove o aviso; não chama cancelamento. O aviso é vinculado à conta e à geração da sessão. O diário persistente de envios incertos, as chaves idempotentes, `version`, `allowedActions`, motivos e metadados do cancelamento permanecem em uso.

O comprovante da avaliação enviada passa a mostrar **“Sua avaliação foi registrada”** e, quando aplicável, **“Sua avaliação está protegida”**. A própria nota, comentário e data continuam disponíveis ao autor. Reputação recebida mantém terminologia e agregados próprios. Não há mudança nas regras de 14 dias, anonimato, coortes, visibilidade da contraparte ou backend de avaliações. Conclusão e cancelamento da contratação também não foram alterados no backend.

## Principais arquivos

| Grupo                 | Arquivos e finalidade                                                                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A — compartilhado/API | `packages/shared/src/password-policy.ts`; `apps/api/src/auth/password-policy.ts`, `data/compromised-passwords.ts`, `auth.validation.ts`, `auth.controller.ts`, `identity.controller.ts`. Política e documentação de senha nova.                                                  |
| A — mobile            | `apps/mobile/src/components/PasswordInput.tsx`; `auth/AuthForm.tsx`, `IdentityScreens.tsx`, `api.ts`. Autofill, confirmação, visualização e boas-vindas.                                                                                                                         |
| B — contratos/API     | `packages/shared/src/index.ts`; `apps/api/src/marketplace/marketplace.controller.ts`, `marketplace.repository.ts`, `prisma-marketplace.repository.ts`, `validation.ts`. Lote atômico e código municipal opcional.                                                                |
| B — mobile            | `apps/mobile/src/marketplace/provider/ServiceSelection.tsx`, `service-suggestions.ts`, `Forms.tsx`, `FlowUI.tsx`; `marketplace/api.ts`, `hooks.ts`, `ProviderScreens.tsx`. Assistente e adaptadores.                                                                             |
| B — municípios        | `packages/shared/src/municipality-catalog.ts`; `apps/mobile/src/location/CityPicker.tsx`, `municipalities.ts`. Catálogo e seletor reutilizável.                                                                                                                                  |
| B — teclado           | `apps/mobile/src/components/KeyboardScroll.tsx`, `ui.tsx`; `apps/mobile/app.json`. Telas, campos e diálogos.                                                                                                                                                                     |
| C                     | `apps/mobile/src/requests/NewRequest.tsx`, `access.tsx`, `api.ts`, `feedback.tsx`, `screens.tsx`; `reviews/RequestReviewPanel.tsx`, `ReviewScreen.tsx`. Confirmação, isolamento de feedback e comprovante próprio.                                                               |
| Testes                | API: `service-batch.test.ts`, `ux-password-policy.test.ts`, `support/memory-marketplace.repository.ts`. Mobile: `ux-auth-navigation.test.tsx`, `ux-components.test.tsx` e atualização das suítes existentes de autenticação, prestador, notificações, solicitações e avaliações. |
| Documentação          | Este documento e as duas licenças dos catálogos.                                                                                                                                                                                                                                 |

## Verificações automatizadas

Resultados finais desta execução (Node 24.22.1). Testes HTTP da API sobem Nest com autenticação real e repositórios em memória; os testes do repositório Prisma verificam a transação/rollback com doubles, sem SQL. Testes mobile exercitam Expo Router e componentes reais com HTTP/SecureStore simulados. Exports Metro não equivalem a execução em dispositivo.

| Verificação                                            | Resultado real                                                                                                                                                                                                                            |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test` — API                                       | 343 aprovados; zero falhas, cancelamentos ou testes ignorados.                                                                                                                                                                            |
| `npm test` — mobile                                    | 265 aprovados em 26 suítes; zero falhas.                                                                                                                                                                                                  |
| `npm run typecheck`                                    | Aprovado em API, mobile e shared.                                                                                                                                                                                                         |
| `npm run lint`                                         | Aprovado.                                                                                                                                                                                                                                 |
| `npm run build:api`                                    | Aprovado.                                                                                                                                                                                                                                 |
| `prisma:validate`                                      | Aprovado por WASM, 18 modelos, sem conexão.                                                                                                                                                                                               |
| `check:migrations`                                     | Contratos estáticos aprovados; nenhum SQL executado.                                                                                                                                                                                      |
| `check:routes`                                         | 42 arquivos de rota, Tabs cliente e Stacks profissionais preservados.                                                                                                                                                                     |
| `check:mobile-runtime`, `check:brand`, `check:secrets` | Aprovados. Runtime verifica fontes; não identifica o bundle que está no aparelho.                                                                                                                                                         |
| `git diff --check`                                     | Aprovado.                                                                                                                                                                                                                                 |
| Exports Metro iOS / Android                            | Ambos aprovados, sem carregar `.env`. Artefatos temporários fora do Git.                                                                                                                                                                  |
| Dependências Expo                                      | Matriz local com `EXPO_OFFLINE=1`: sem divergências, com aviso do Expo de que a validação offline é limitada. Consulta online bloqueada pelo proxy (`Forbidden`), sem alterar pacotes/verificadores.                                      |
| Expo Doctor                                            | 18 de 20 verificações passaram. Schema remoto e React Native Directory ficaram bloqueados por rede (`EAI_AGAIN exp.host`/falha de consulta); não aprovados artificialmente. `expo config --type public` local passou, inclusive `resize`. |

Os testes novos cobrem política de senha e recuperação com uso único/revogação, confirmação/visualização, onboarding e retomada autenticada, múltiplas categorias, descrições individuais, rascunhos, repetição do lote após resposta perdida, rollback Prisma, seleção municipal e compatibilidade legada, fechamento do aviso sem cancelamento e isolamento entre logins. As suítes existentes de sessão, refresh, conclusão, cancelamento e privacidade também passaram. Nenhum teste foi excluído ou silenciado.

Comandos disponíveis na raiz, sem acesso ao banco:

```powershell
Set-Location C:\projetos\omini
git branch --show-current
# Deve mostrar feature/fase-2-8-cadastro-recuperacao-verificacao.
# Estas alterações ainda precisam ser transferidas/publicadas com autorização.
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
npm.cmd run doctor -w @omini/mobile
npm.cmd run export:ios -w @omini/mobile
npm.cmd run export:android -w @omini/mobile
git diff --check
```

Não usar `db:check`, migrate, reset, seed, GRANT ou SQL para validar esta mudança. O postinstall de `npm ci` apenas gera o cliente Prisma. Não é necessária nova migration para esta entrega. As migrations anteriores pendentes não ganham autorização por causa deste documento.

## Homologação física — ainda pendente

### Preparação comum no Windows

1. Confirmar a branch acima e receber esta revisão antes de testar. Não fazer merge com a Fase 2.9. Instalar e executar as verificações anteriores com `npm.cmd`, que evita o bloqueio de `npm.ps1`.
2. Usar somente a API isolada já aprovada para testes, HTTP 3001 e SQL `127.0.0.1:15433/OminiDB`, runtime `omini_app`. Conferir localmente esses valores sem colar credenciais. O [launcher isolado, seção 7](fase-2-8-homologacao-controlada.md#7-api-isolada-e-validação-dos-endpoints--futuro-autorizado) valida destino e flags e lê exclusivamente `.env.homologacao`; executar somente na janela autorizada de testes. **Não iniciar a API pelo `.env` principal nem usar porta SQL 1433.** Não aplicar migrations para esta melhoria de UX. Manter transportes e identidade na configuração autorizada, com e-mail/SMS `disabled`.
3. No segundo PowerShell, conferir o IPv4 com `ipconfig`. iPhone/Samsung e Windows devem usar a mesma rede. Conferir `EXPO_PUBLIC_API_URL=http://<IPv4-atual-do-Windows>:3001/api` no ambiente mobile local (o endereço `localhost` não funciona no telefone). Não publicar o arquivo. Testar no navegador do telefone `http://<IPv4>:3001/api/health`; esse endpoint apenas comprova alcance/liveness.
4. Iniciar Metro sem reutilizar bundle antigo:

```powershell
Set-Location C:\projetos\omini
npm.cmd run dev:mobile -- --clear
```

5. Abrir pelo QR no Expo Go compatível com SDK 58. Confirmar logs/versão do bundle no terminal. Testar fontes ampliadas e larguras pequenas, sem teclado ou botões cortados. Não usar `--force`, alterar verificadores ou trocar dependências para ocultar incompatibilidades.

### iPhone — cliente

1. Cadastrar cliente com senha exclusiva de oito caracteres; sete e senhas comuns devem falhar. Divergir a confirmação: mensagem específica e nenhum envio. Alternar os dois olhos sem mudar o conteúdo. Repetir com senha longa sugerida pelo iOS.
2. Login: verificar sugestões/salvamento/recuperação com o gerenciador habilitado. Exercitar “Manter minha sessão iniciada” ligado/desligado, reinício, logout offline e expiração/refresh; credencial antiga deve continuar aceita. Registrar se o Expo Go deixa de oferecer salvamento; isso não pode ser marcado como aprovado só pelos hints.
3. Em cadastro, conta, descrição da solicitação, recuperação e avaliação, focar o último campo, digitar várias linhas, abrir/fechar teclado, rolar e tocar a ação final. Repetir com texto ampliado e modal aberto.
4. Solicitar serviço real autorizado de testes: “Solicitação enviada!”; “Entendi” só fecha o aviso. Criar outra e usar “Ver solicitação”: ID e detalhes corretos. Repetir perda de rede durante envio para conferir recuperação, sem duplicação.
5. Cancelar pelos detalhes com motivos/confirmacão/contexto exigidos pelo estado; verificar histórico, estado final e bloqueio de ações incompatíveis. Exercitar aceite/início/conclusão sem alterar a política existente.
6. Após conclusão permitida, enviar avaliação. Conferir comprovante próprio, nota, comentário/data e mensagem de proteção. A avaliação individual da outra pessoa não aparece; reputação agregada continua protegida.

### Samsung — prestador

1. Cadastro Prestador e Ambos, telefone/WhatsApp/consentimento independentes e confirmação de senha. Login sem serviços: testar “Configurar mais tarde” → painel e “Cadastrar meus serviços” → assistente. Conta com serviços não recebe introdução. Retomada autenticada/deep link mantém o destino.
2. Selecionar duas especialidades de Elétrica e uma de Hidráulica, voltar e conferir as três. Editar uma descrição, apagar outra e manter a terceira. Rascunhar “Outro serviço”, trocar categoria e voltar: texto preservado. Salvar o lote; cada serviço deve aparecer separado.
3. Tocar duas vezes em salvar; desconectar/reconectar em tentativa controlada; repetir o mesmo lote. Não deve duplicar, sobrescrever descrições existentes ou reativar pausados. Editar/pausar/reativar cada registro individualmente pela gestão existente.
4. Configurar cidades: digitar “Ararangua”, escolher “Araranguá — SC”; UF automática. Só digitar não permite salvar. Conferir municípios homônimos, busca inexistente, alteração e funcionamento do seletor sem rede. O salvamento ainda requer API.
5. Nas descrições, perfil e diálogos, testar teclado Samsung/Gboard e fontes ampliadas, incluindo último campo/CTA com várias linhas. Registrar versão Android, teclado e Expo Go. O ajuste nativo `resize` também requer validação em build próprio antes de distribuição.
6. Receber solicitação, aceitar, iniciar, informar conclusão, cancelar quando permitido e avaliar na janela válida. O próprio comprovante é identificado como enviado; notas/comentários individuais do cliente permanecem privados.

Resultado de SQL Server, iPhone, Samsung, autofill nativo, geometria do teclado e transporte externo: **não validado nesta execução**. Esta entrega prepara homologação controlada; não declara a Fase 2.8 integralmente homologada.

## Inventário completo desta entrega

49 arquivos: 32 modificados e 17 novos. Lista conferida incluindo arquivos não rastreados; nenhum arquivo foi preparado para commit.

```text
apps/api/src/auth/auth.controller.ts
apps/api/src/auth/auth.validation.ts
apps/api/src/auth/data/compromised-passwords.ts
apps/api/src/auth/identity.controller.ts
apps/api/src/auth/password-policy.ts
apps/api/src/marketplace/marketplace.controller.ts
apps/api/src/marketplace/marketplace.repository.ts
apps/api/src/marketplace/prisma-marketplace.repository.ts
apps/api/src/marketplace/validation.ts
apps/api/test/service-batch.test.ts
apps/api/test/support/memory-marketplace.repository.ts
apps/api/test/ux-password-policy.test.ts
apps/mobile/app.json
apps/mobile/src/auth/AuthForm.tsx
apps/mobile/src/auth/IdentityScreens.tsx
apps/mobile/src/auth/api.ts
apps/mobile/src/components/KeyboardScroll.tsx
apps/mobile/src/components/PasswordInput.tsx
apps/mobile/src/components/ui.tsx
apps/mobile/src/location/CityPicker.tsx
apps/mobile/src/location/municipalities.ts
apps/mobile/src/marketplace/ProviderScreens.tsx
apps/mobile/src/marketplace/api.ts
apps/mobile/src/marketplace/hooks.ts
apps/mobile/src/marketplace/provider/FlowUI.tsx
apps/mobile/src/marketplace/provider/Forms.tsx
apps/mobile/src/marketplace/provider/ServiceSelection.tsx
apps/mobile/src/marketplace/provider/service-suggestions.ts
apps/mobile/src/requests/NewRequest.tsx
apps/mobile/src/requests/access.tsx
apps/mobile/src/requests/api.ts
apps/mobile/src/requests/feedback.tsx
apps/mobile/src/requests/screens.tsx
apps/mobile/src/reviews/RequestReviewPanel.tsx
apps/mobile/src/reviews/ReviewScreen.tsx
apps/mobile/test/auth-navigation.test.tsx
apps/mobile/test/contact-reviews-navigation.test.tsx
apps/mobile/test/marketplace-navigation.test.tsx
apps/mobile/test/notifications-navigation.test.tsx
apps/mobile/test/phase28-auth-ui.test.tsx
apps/mobile/test/requests-navigation.test.tsx
apps/mobile/test/ux-auth-navigation.test.tsx
apps/mobile/test/ux-components.test.tsx
docs/fase-2-8-ux-cadastro.md
docs/licenses/municipios-brasileiros.txt
docs/licenses/seclists.txt
packages/shared/src/index.ts
packages/shared/src/municipality-catalog.ts
packages/shared/src/password-policy.ts
```
