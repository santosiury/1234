# Omini — Plano diretor de desenvolvimento (atualizado)

> Versão corrigida do "Plano Diretor" originalmente escrito pelo ChatGPT. O
> original mandava retomar a Fase 2.8 (build no Windows, branch
> `feature/fase-2-8`, commit `a08805a`). Isso ficou **obsoleto**: as fases 2.8,
> 2.9, 3.0 e 3.1 já foram implementadas, enviadas e homologadas. Este documento
> reflete o estado real em **2026-12-14** e passa a ser a referência de trabalho.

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
1. **Exclusão de conta dentro do app (P0, bloqueante para App Store — Apple 5.1.1(v)).** Não implementada. O plano original a deixou "planejada" dentro de 3.0/3.1; na prática não foi feita. Não depende de fornecedor externo. **Candidata a próxima entrega.**
2. **Recuperação de senha e verificação de e-mail reais (Bloco B da 2.8).** Adiada até haver domínio próprio. Plano combinado: relay HTTPS (Cloudflare Workers) + Resend; SMS desligado no piloto. Só pode ser concluída com domínio.

### Fases futuras (ainda não iniciadas)
3. **Fase 3.2 — Portfólio e credibilidade.** Fotos de trabalhos + moderação, verificação de prestadores, indicadores de desempenho. Exige decisão de armazenamento de objetos (não guardar imagem em campo de texto).
4. **Fase 3.3 — Planos e assinaturas.** **Revisão de pagamentos/jurídica ANTES do código** (possível In-App Purchase/Google Play Billing). Bloqueada até essa decisão.
5. **Fase 3.4 — Controle financeiro do prestador.** Módulo isolado e privado; sem integração bancária. Sem dependências externas.
6. **Fase 3.5 — Infraestrutura, conformidade e lançamento.** Hospedagem, domínio, HTTPS, backups, LGPD, CI/CD. Depende de infra de produção.
7. **Fase 3.6 — Push remoto.** Adiada até builds nativos.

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

Escolher, entre as entregas que **dão para construir agora** sem depender de fornecedor de pagamento, domínio ou provedor de SMS:

- **Exclusão de conta no app (P0)** — recomendada: bloqueante para publicação e sem dependências externas.
- **Fase 3.2 — Vitrine/portfólio** — próxima na ordem do roadmap (exige decisão de armazenamento de fotos).
- **Fase 3.4 — Controle financeiro** — módulo isolado, sem dependências externas.

Cada uma começa pelo padrão de entrega: situação inicial → requisitos → arquitetura (incluindo migration proposta, se houver) → implementação incremental → testes → homologação → gate de aprovação.
