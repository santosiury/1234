# Fase 3.5 — Infraestrutura, conformidade e lançamento

Branch: `feature/fase-3-5-infra-lancamento`, criada da `main` em `5e13bf9`. Decisões de origem: `docs/plano-diretor-omini.md`, seção "Fase 3.5 — decisões já tomadas".

## Situação em 2026-12-20

| Item | Estado |
|---|---|
| Domínio `omini.cloud` (Hostinger) | ativo; vence em 2027-12-19; **renovação automática desligada** |
| Resend, domínio `omini.cloud`, região São Paulo | **verificado** (DKIM `resend._domainkey`, CNAME `rsend` e `send`) |
| DMARC | `v=DMARC1; p=none;` (só monitora; endurecer depois dos primeiros envios) |
| Chave de API do Resend | **ainda não criada** (só quando for homologar o envio) |
| VPS | não contratada |
| Bloco 1 — recuperação de senha e reforços (código) | implementado, testado e **homologado no iPhone em 2026-12-20** (envio real pelo Resend) |

## Bloco 1 — Recuperação de senha por código e reforços de senha

### O que mudou

**Recuperação por código de 6 dígitos (no lugar do token de 43 caracteres).**
- O e-mail traz um código de 6 números, válido por 15 minutos, de uso único, com até 5 tentativas. Depois da 5ª tentativa errada o código morre, mesmo que a próxima tentativa fosse certa.
- O código fica ligado à conta e ao e-mail: um código de uma conta não serve para outra. A API guarda só o HMAC do código.
- `POST /api/auth/password/reset` recebe `{ email, code, password }` (o campo `token` deixou de existir). Resposta de erro única para e-mail desconhecido, conta inativa, código errado, vencido ou usado.
- Reenvio de um mesmo pedido pela fila durável gera o **mesmo** código (derivado do ID do pedido), para não mandar dois códigos diferentes.
- Novo limite: no máximo **20 códigos por e-mail em 24 horas** (`IDENTITY_DAILY_MAX`), além da espera de 60 s e do limite de 10 por hora que já existiam. Com 5 tentativas por código, isso limita um atacante a 100 palpites por dia num espaço de 1.000.000.
- A busca da conta pelo hash do token (`recoveryAccount`) foi removida.

**Envio direto pelo Resend.**
- `IDENTITY_EMAIL_TRANSPORT=resend`, com `RESEND_API_KEY` e `IDENTITY_EMAIL_FROM` (ex.: `Omini <nao-responda@omini.cloud>`). O relay `https` continua aceito.
- Chamada `POST https://api.resend.com/emails` sem biblioteca nova, com `redirect: "error"`, 10 s de limite e `Idempotency-Key: identity/<id do pedido>` nos códigos. Só conta como enviado com HTTP 200 e um `id` na resposta. Erros do provedor nunca aparecem em respostas ou logs.
- A configuração confere só o formato da chave e do remetente e nunca mostra os valores em erro. Continua restrita ao ambiente isolado de testes (porta 3001, banco `127.0.0.1:15433`) até a VPS.
- Textos do e-mail em português simples. O código vai **só no corpo**, nunca no assunto, para não aparecer na tela bloqueada. Sem rastreio de abertura ou de clique.

**Aviso de senha trocada.**
- Depois de um reset concluído, a API manda "A senha da sua conta no Omini foi trocada", sem código e sem link, dizendo o que fazer se não foi a pessoa. Se o aviso falhar, a senha nova continua valendo (fica só um aviso no log, sem dados da pessoa). Pelo relay o aviso não é enviado.

**Senhas proibidas (lista ampliada, local, sem consulta a terceiros).**
- Mantido: 8 a 128 caracteres, sem regras de composição, corpus de 2.087 hashes da 2.8.
- Novo, igual no app e na API (`packages/shared/src/password-policy.ts`):
  - palavra comum no Brasil sozinha ou com números/símbolos (times, fé, amor e família, cidades, nomes mais comuns, linhas do teclado, `omini`, `senha`): `flamengo2024`, `Maria@123`, `deus é fiel`, `teamo123`;
  - só números com menos de 12 dígitos (datas, telefones): `15031990`;
  - sequências de teclado e repetições curtas: `1q2w3e4r`, `abcabcabc`;
  - o próprio nome ou e-mail da pessoa com números: `joaosilva1`. No cadastro a API confere e-mail e nome; no reset, o e-mail.
- Frases continuam aceitas: `casa amarela no morro`, `flamengo campeão de 1981`.

**App.**
- "Esqueci minha senha" virou um fluxo de 2 passos com títulos "Passo 1 de 2" e "Passo 2 de 2". Depois de enviar, o app vai **direto** para o passo do código.
- Campo "Código de 6 números" com teclado numérico e preenchimento automático do código (`oneTimeCode`); espaços e traços colados são descartados.
- Botões "Enviar código", "Já tenho um código", "Não recebi o código" e, no fim, "Entrar com a senha nova". A mensagem neutra pede para olhar também o spam.
- A checagem de senha no app usa o e-mail (e, no cadastro, o nome) da pessoa.

### Ajuste depois da homologação: contatos em Minha conta

A verificação do e-mail pelo código funcionou no iPhone. A do celular depende de SMS, que continua desligado no piloto. Para não parecer defeito ou pendência:
- com o SMS desligado, "Celular: confirmação por SMS em breve" e a frase "Você não precisa fazer nada agora…"; o botão "Verificar meu celular" some e volta sozinho quando a API informar que o SMS está disponível;
- o botão "Verificar meu e-mail" some depois que o e-mail está verificado (volta se o e-mail mudar, porque a troca desfaz a verificação);
- o aviso de envio indisponível deixou de citar só o e-mail quando os dois estão desligados.

### Fora deste bloco

- **Associated Domains (`webcredentials`)**: precisa do Team ID da Apple e do arquivo `apple-app-site-association` publicado em `https://omini.cloud/.well-known/`, ou seja, da VPS no ar. Fica para o bloco de infraestrutura.
- Liberar a identidade fora do ambiente de testes (produção na VPS).
- Migration `20261129000000_identity_access`: nada mudou no esquema. Aplicar no banco de testes continua exigindo autorização própria.

### Verificação

- API: `npm.cmd test` 488/488, incluindo `identity-code.test.ts` (código, tentativas, limite diário, conta errada, aviso, Resend, configuração) e `password-rules.test.ts`.
- App: Jest 392/392.
- Typecheck e lint da raiz sem erros.

### Homologação (2026-12-20)

Feita no iPhone com a API de homologação (`apps/api/.env.homologacao`, transporte `resend`) e o banco de testes, onde as tabelas de identidade já existiam. Conta nova com e-mail real: pedido de código, recebimento pelo Resend e troca de senha concluídos. Contas com `@example.com` não recebem e-mail: a senha antiga continuou valendo, como esperado. Usar só e-mails reais nos testes, para não gerar devoluções que prejudicam a reputação do domínio.

### Passos que foram seguidos

1. Criar no Resend uma chave **só de envio** e **só para `omini.cloud`**; o responsável cola em `.env.homologacao` (`RESEND_API_KEY`), junto com `IDENTITY_EMAIL_FROM`, `IDENTITY_EMAIL_TRANSPORT=resend` e `IDENTITY_ENABLED=true`. A chave nunca passa pelo chat.
2. Conferir no banco de testes se a migration de identidade já está aplicada (consulta só de leitura, autorizada) e, se não estiver, aplicar com autorização.
3. Reiniciar a API de homologação (autorizado) e testar no iPhone: pedir código, receber o e-mail, errar o código, trocar a senha, receber o aviso, entrar com a senha nova.
