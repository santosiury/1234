# Melhorias: boas-vindas no cadastro, seleção de serviços e avisos em tempo real

Rodada de ajustes antes da próxima fase, pedida após uso no aparelho.
Homologada no aparelho em 2026-12-17.

## 1. Boas-vindas após o cadastro

**Situação.** Depois de criar a conta, o app mostrava uma mensagem genérica e
pedia para entrar de novo, digitando e-mail e senha outra vez.

**O que mudou.** O cadastro termina numa tela "Boas-vindas, Nome!", com os
próximos passos de acordo com os perfis escolhidos e o botão **Entrar na
conta**, que faz o login com as credenciais recém-digitadas.

- As credenciais ficam só na memória do formulário e só até o toque em
  "Entrar na conta"; nada é gravado.
- A API não mudou: o cadastro continua respondendo de forma genérica (sem
  revelar se o e-mail já existia). A tela de boas-vindas é igual em todos os
  casos; se o login for recusado, o app mostra o erro e oferece "Ir para o
  login". Falha de conexão permite tentar de novo.
- Um prestador sem serviços entra direto em "Vamos preparar seu perfil
  profissional?", como no login normal.

## 2. Seleção de serviços

- Novo componente `CheckOption` (`apps/mobile/src/components/ui.tsx`): caixa
  arredondada que fica verde com um check; substitui os caracteres "☑/☐".
- **Marcar todos / Desmarcar todos** no topo de cada tipo de serviço, quando há
  dois ou mais serviços ainda não cadastrados. Seleção parcial mostra um traço
  (estado `mixed` para leitores de tela). Serviços já cadastrados nunca são
  marcados em lote, e o limite de 50 por envio continua valendo.

## 3. Avisos de solicitação em tempo real

**Situação.** O app consultava o servidor a cada 25 s, e o cliente fazia 7
requisições em sequência por consulta. Um pedido novo podia levar quase meio
minuto para aparecer, e muitas vezes só aparecia ao trocar de tela.

**Arquitetura.** Server-Sent Events, sem dependência nova:

- API: `GET /api/requests/events` (`@Sse`, mesmos guardas de sessão e limite
  de requisições). `RequestEvents` (`apps/api/src/requests/request-events.ts`)
  distribui as mudanças. O serviço de solicitações publica **depois** que a
  transação foi gravada, só em criação e transições reais (reenvios
  idempotentes e ações recusadas não publicam), e só para os dois
  participantes.
- O evento leva apenas `{ id, version }`; o app busca os detalhes pelos
  endpoints autorizados. Eventos: `ready`, `request`, `ping` (a cada 20 s).
- Cada conexão é encerrada pelo servidor após 10 minutos (antes de o token de
  15 minutos vencer); o app reconecta com token válido. Isso também limita o
  tempo em que uma sessão revogada ainda receberia avisos. No máximo 3
  conexões por conta.
- App: `RequestLiveStream` (`apps/mobile/src/requests/notifications/live.ts`)
  usa `XMLHttpRequest` com leitura incremental, já que o `fetch` do React
  Native não entrega o corpo em fluxo. Reconecta com espera crescente (1 s até
  30 s), trata 401 renovando o token uma vez (`SessionManager.streamAccess`),
  429 aguardando 60 s, e considera a conexão morta após 45 s sem dados.
- O monitor de avisos atualiza na hora a cada evento. Com o canal no ar, a
  consulta periódica vira rede de segurança (60 s); com o canal fora, volta a
  cada 15 s. As consultas do cliente por status agora saem em paralelo.

**Limitações conhecidas.**

- Com o app fechado ou em segundo plano não há aviso: isso exige push do
  sistema (Expo Push), previsto para outra fase.
- A distribuição é em memória, numa única instância da API. Com mais de uma
  instância atrás de um balanceador, `RequestEvents.publish` precisa passar por
  um canal compartilhado (por exemplo, Redis pub/sub).
- Proxies na frente da API não podem bufferizar `text/event-stream`; o Nest já
  envia `X-Accel-Buffering: no` e `Cache-Control: no-transform`.

## Testes

- API (402): `request-events.test.ts` (entrega só aos participantes, limite
  por conta, pulsação, fim por tempo de vida e no desligamento) e dois testes
  de ponta a ponta em `requests.test.ts` (aviso aos dois lados e a mais
  ninguém; nada em reenvio ou ação recusada; exige sessão; quarta conexão
  recusada com 429).
- App (339): `request-live.test.ts` (leitura do formato SSE, regras de
  endereço, reconexão, renovação após 401, 429, silêncio, ambiente sem
  `XMLHttpRequest`, intervalo do monitor, `streamAccess`); boas-vindas e login
  automático; "Marcar todos" com estado parcial.

## Gate

Aprovado: testes automatizados, typecheck e lint limpos, e homologação no
aparelho dos três itens. Sem migração e sem permissão nova no banco.
