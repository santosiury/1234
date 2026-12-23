# Omini — Plano diretor de desenvolvimento (atualizado)

> Versão corrigida do "Plano Diretor" originalmente escrito pelo ChatGPT. O
> original mandava retomar a Fase 2.8 (build no Windows, branch
> `feature/fase-2-8`, commit `a08805a`). Isso ficou **obsoleto**: as fases 2.8,
> 2.9, 3.0 e 3.1 já foram implementadas, enviadas e homologadas. Este documento
> reflete o estado real em **2026-12-14** e passa a ser a referência de trabalho.
>
> **Atualização de 2026-12-20:** a exclusão de conta (`272776b`) e a Fase 3.4 (PR #5, merge `5e13bf9`) estão na `main`. A próxima fase é a 3.5; o desenho de recuperação e segurança de senha está na seção "Fase 3.5 — decisões já tomadas".

## Estado real do repositório (fonte da verdade)

- Branch de trabalho: `feature/fase-3-0-moderacao-admin`, HEAD `b94b371`.
- Essa branch **contém** 2.8 (`0c99994`), 2.9 (`49b0728`) e todo o 3.0+3.1.
- Ainda **não há** pull request para a `main`.
- Testes atuais: API ~388, app ~325, painel admin 24; typecheck, lint e verificações (rotas, runtime mobile, segredos, marca, migrations) ok.
- Ambiente de homologação: SQL Server `127.0.0.1:15433/OminiDB` (runtime `omini_app`, migrador `omini_migrator`), API na porta 3001 pelo launcher controlado, painel admin em `127.0.0.1:5173`. Serviço `MSSQL$OMINI_TEST` é manual (iniciar como admin após reiniciar). O IP da LAN muda entre sessões: conferir `apps/mobile/.env.local` a cada retomada. O banco principal `OMINI` na porta 1433 permanece proibido para testes/migrations.

## O que já foi feito (do plano original)

| Fase | Estado real | Observações |
|---|---|---|
| **2.8 — cadastro, experiência, recuperação/verificação** | **Homologada e enviada** (`0c99994`), **exceto** o Bloco B de envio real | Cadastro cliente/prestador/ambos, login e sessão, gerenciador de senhas, onboarding, seleção múltipla de serviços/categorias, municípios offline, lote transacional — tudo homologado no aparelho. **Pendente (adiado):** envio real de recuperação de senha e verificação de e-mail/SMS. |
| **2.9 — catálogo e conclusão** | **Homologada e enviada** (`49b0728`) | Multicategoria conferido, isolamento de sessão por geração, "Informar conclusão" com a regra atual (o critério extra foi descartado pelo responsável). |
| **3.0 — denúncias, disputas, moderação, antifraude** | **Implementada, enviada e homologada** | Denúncias/bloqueio (B2+B3+B7), sanções e recurso (B4), ocultação de catálogo (B6), **antifraude = somente sinais** (B5; nenhum bloqueio automático, cada sinal leva à ficha da conta). Fundamentos de admin e auditoria (B1). |
| **3.1 — painel administrativo** | **Implementada, enviada e homologada** (unificada com a 3.0) | Decisão de arquitetura resolvida: **painel web separado** em `apps/admin` (Vite + React), não Next.js. Autorização estrita, auditoria, indicadores só de contagem. |

**Extras feitos, fora do plano original:**
- Correção da queda `EREQINPROG` (rollback de transação do adapter mssql sob timeout).
- Aviso ao prestador, na própria área do app, quando a moderação oculta o perfil ou um serviço (só data; motivo continua interno) — `b94b371`.
- Teste de segurança caixa-preta na API de homologação (54 sondagens: sem auth, papel errado, JWT falsificado, injeção, validação; + IDOR real com dados entre contas). Nada vazou; nada quebrou.

## O que falta (etapas faltantes)

### Dentro de fases "concluídas"
1. ~~**Exclusão de conta dentro do app (P0, Apple 5.1.1(v)).**~~ **Concluída** (`272776b`, homologada, na `main`).
2. **Recuperação de senha e verificação de e-mail reais (Bloco B da 2.8).** Código pronto e desligado; depende de domínio e de um serviço de e-mail. **Entra na Fase 3.5**, com o desenho revisado em 2026-12-20 (código de 6 dígitos no lugar do token, envio direto da API; ver abaixo). SMS continua desligado no piloto.

### Fases futuras (ainda não iniciadas)
3. **Fase 3.2 — Portfólio e credibilidade.** Fotos de trabalhos + moderação, verificação de prestadores, indicadores de desempenho. Exige decisão de armazenamento de objetos (não guardar imagem em campo de texto).
4. **Fase 3.3 — Planos e assinaturas.** **Revisão de pagamentos/jurídica ANTES do código** (possível In-App Purchase/Google Play Billing). Bloqueada até essa decisão.
5. ~~**Fase 3.4 — Controle financeiro do prestador.**~~ **Concluída** (PR #5, merge `5e13bf9`, homologada no iPhone).
6. **Fase 3.5 — Infraestrutura, conformidade e lançamento (PRÓXIMA).** Hospedagem, domínio, HTTPS, backups, LGPD, CI/CD, publicação nas lojas, recuperação de senha e reforços de senha. Decisões já tomadas na seção seguinte.
7. **Fase 3.6 — Push remoto.** Adiada até builds nativos.

## Fase 3.5 — decisões já tomadas (2026-12-20)

**Hospedagem (recomendação aceita para a compra):**
- VPS KVM na Hostinger (KVM 2 já atende o piloto; KVM 4 dá folga), datacenter no **Brasil (São Paulo)**, se disponível.
- **Ubuntu LTS** com **Docker**, sem painel de controle. SQL Server pela imagem oficial da Microsoft em contêiner, edição **Express** (gratuita, permitida em produção, limite de 10 GB por banco). A edição Developer não pode ser usada em produção.
- **Sem** o backup diário pago da VPS. No lugar: backup nativo do SQL Server (completo diário + log), enviado para armazenamento fora da VPS. Nenhum usuário real antes desse backup estar funcionando e testado com uma restauração.
- Domínio grátis do primeiro ano e proteção WHOIS mantidos.

**Recuperação de senha (aprovado pelo responsável):**
- Trocar o token de 43 caracteres por um **código de 6 dígitos** por e-mail: válido por 15 minutos, no máximo 5 tentativas por código, reenvio com espera e limite por hora (os limites atuais da 2.8 continuam). O público tem pouca familiaridade com tecnologia; copiar um token longo do e-mail não é viável.
- Reset continua encerrando todas as sessões e não faz login automático. A resposta de "esqueci a senha" continua neutra.
- Envio de e-mail por um provedor (Resend ou equivalente) **chamado direto pela API** na VPS, sem o relay intermediário planejado antes. Configurar SPF, DKIM e DMARC no domínio.
- Antes de ligar: aplicar a migration `20261129000000_identity_access` no banco de testes (autorização própria), permissões, e homologar no iPhone.
- Depois da publicação nativa: avaliar link que abre o app (universal link) como alternativa ao código.

**Segurança da senha (aprovado pelo responsável):**
- A Apple não exige tamanho mínimo de senha. Exige: exclusão de conta no app (feita), "Entrar com a Apple" só se houver login social (o Omini não tem), HTTPS, política de privacidade e conta de teste para a revisão.
- Já atende: Argon2id (64 MiB, t=3, p=1), 8 a 128 caracteres, bloqueio de senhas óbvias, sem regras de composição, colar permitido, mostrar senha, AutoFill do iOS, limite de tentativas.
- O NIST SP 800-63B-4 (2025) pede 15 caracteres para senha como fator único; **decisão: manter o mínimo de 8** pelo perfil do público, com três reforços:
  1. lista ampliada de senhas proibidas (mais vazadas e comuns no Brasil), local na API, sem consultar terceiros;
  2. **Associated Domains** (`webcredentials`) ligando o app ao domínio, para o iPhone sugerir e guardar senha forte;
  3. e-mail de aviso sempre que a senha for trocada.

## Prontidão para as lojas — diagnóstico guardado (2026-12-20)

Revisão de um roteiro externo ("App Store Compliance, Mobile Security & Release Management"). **Decisão do responsável: adiar para depois das próximas fases e retomar depois.** Nada disso foi iniciado. Frase para retomar: **"Retomar a prontidão para as lojas"**.

**Já atendido:** exclusão de conta no app; Argon2id, sessões de 15 min com rotação e revogação; recuperação por código, aviso de troca e senhas proibidas (Bloco 1 da 3.5); tokens no Keychain/Keystore (`expo-secure-store`); denúncia, bloqueio e painel de moderação (3.0, `apps/admin`); autorização por dono do recurso no servidor; CI com tipos, lint, testes, migrations, busca de segredos e exportação Android/iOS; nenhuma permissão sensível (localização, câmera, rastreamento); e-mail com domínio próprio, DKIM e DMARC.

**Falta — P0 (bloqueia publicação):** contas de desenvolvedor Apple/Google (decisão pessoa física × empresa, CNPJ/D-U-N-S); política de privacidade e termos com URL pública (rascunho técnico + revisão jurídica); página web de pedido de exclusão (exigência do Google); EAS, assinaturas, TestFlight e teste fechado; API em produção com HTTPS, backup externo e restauração testada; contas de demonstração para revisores.
**Falta — P1:** ambientes dev/homologação/produção separados no app; recuperação liberada em produção; monitoramento mínimo (queda da API e travamentos do app); encerramento organizado da API e rotação de logs; registro da versão dos termos aceita; formulários Data Safety / App Privacy; Associated Domains.
**P2/P3:** testes de carga, DMARC `quarantine`, verificação por SMS, exportação de dados.

**Pontos de atenção a decidir cedo na retomada:**
1. Identificador do app: `com.omini.app` não tem disponibilidade confirmada e é permanente no Google após a 1ª publicação. Recomendação: `cloud.omini.app` (domínio próprio), trocar antes de qualquer cadastro.
2. Conta pessoal no Google exige teste fechado com testadores mínimos por um período (≈12 pessoas por 14 dias, a confirmar) — planejar com antecedência.
3. Planos/destaques da 3.3 são produto digital: provável exigência de cobrança da loja (Apple 3.1.1 / Google Play Billing); conferir as regras vigentes no Brasil antes de desenhar a 3.3.
4. Confirmar nas fontes oficiais valores (US$ 25 Google, US$ 99/ano Apple) e requisitos.

**Como encaixar (sem numeração paralela):** blocos da Fase 3.5 — 2: identidade do app e ambientes; 3: privacidade (inventário, política, termos, aceite, página de exclusão); 4: infraestrutura na VPS; 5: contas, builds e testes de loja; 6: material das lojas, revisores e checklist de lançamento. Documentação no padrão atual (`docs/fase-*.md`), sem criar a árvore paralela de ~20 arquivos sugerida pelo roteiro externo.

## Correções e melhorias incorporadas ao plano

1. **Ponto de retomada atualizado.** A "AÇÃO IMEDIATA" do plano original (build da 2.8) não vale mais. A ação atual é escolher a próxima entrega (ver abaixo).
2. **Regras obsoletas removidas.** "Não abrir a branch 2.9" e "não iniciar a 3.0" não se aplicam: 2.9 e 3.0 já estão nesta branch.
3. **Exclusão de conta promovida.** Deixa de ser um item diluído em 3.0/3.1 e passa a ser uma entrega própria e explícita (P0), recomendada antes das fases de vitrine/finanças, por ser bloqueante de publicação e independente de terceiros.
4. **Decisões já tomadas registradas:** antifraude = só sinais; painel = Vite/React separado; "Informar conclusão" mantém a regra atual.
5. **Contagens de teste do plano original (343/265) substituídas** pelas atuais (~388/~325/24), que devem ser reconferidas a cada entrega, não citadas de memória.
6. **Estratégia de branch a decidir.** O plano original pede uma branch por fase, mas 2.8→3.1 foram empilhadas em `feature/fase-3-0-moderacao-admin` sem PR para a `main`. Antes de abrir a próxima fase, decidir: (a) abrir PR e integrar à `main`, começando a próxima fase de uma base limpa; ou (b) continuar empilhando. Recomendação: integrar à `main` primeiro.

## Regras de execução (mantidas do plano original, continuam válidas)

- Uma fase por vez, com aprovação do responsável entre etapas; nada avança automaticamente.
- Distinguir sempre: planejado / implementado / testado / publicado / atualizado no Windows / testado em SQL real / homologado em aparelho / aprovado.
- Git: sem `reset --hard`, `clean`, force push, merge/rebase destrutivo, commit ou push sem autorização. Não mexer na `main` sem autorização.
- Banco: nenhuma migration, seed, exclusão, permissão ou restauração automática; porta 1433 proibida; nunca apontar a aplicação ao principal se o teste falhar. Migration só com autorização, uma a uma.
- Não imprimir senhas, tokens, connection strings.
- Qualidade: tipagem forte, contratos compartilhados, autorização por recurso, idempotência, integridade transacional, acessibilidade, mensagens claras.
- Um checkpoint por vez na interação com o responsável; apresentar alternativas + recomendação quando houver decisão de negócio pendente.

## Ação atual (próximo passo)

**Fase 3.5, em andamento** em `feature/fase-3-5-infra-lancamento` (acompanhamento em `docs/fase-3-5-infra-lancamento.md`). Domínio `omini.cloud` verificado no Resend; Bloco 1 (recuperação por código, Resend, aviso de troca e senhas proibidas) implementado e aguardando homologação. A parte de infraestrutura espera a VPS. Ordem sugerida depois dela: 3.6 (push, destravada pelos builds nativos da 3.5), 3.2 (portfólio, exige decisão de armazenamento de fotos) e 3.3 (bloqueada até a revisão jurídica e de pagamentos).

Itens pequenos guardados: excluir clientes nas finanças, "Opção 2" (serviço completo numa tela), atalho "Dados do recibo" em Minha conta, política de privacidade citando finanças e CPF/CNPJ nos recibos (entra na 3.5).

Cada uma começa pelo padrão de entrega: situação inicial → requisitos → arquitetura (incluindo migration proposta, se houver) → implementação incremental → testes → homologação → gate de aprovação.
