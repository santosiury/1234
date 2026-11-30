# Fase 2.6 — janela protegida de avaliação em 7 dias (proposta)

Esta alteração está **preparada no GitHub, não aplicada ao banco**. Instância principal SQL Server 1433 fora de escopo.

## Regras

- Novas conclusões de serviço terão janela de **7 dias corridos** desde completedAt (UTC).
- Janelas já gravadas com 14 dias mantêm a data original. Não há UPDATE ou retroatividade.
- Ambos enviaram avaliação: liberação interna imediata. Apenas uma avaliação enviada: publicador libera essa nota ao vencer closesAt, independentemente da contraparte. Nenhuma avaliação enviada: nenhuma nota criada.
- Divulgação pública continua condicionada a lotes de pelo menos 5 autores distintos por destinatário/direção. Identidades, comentários e notas individuais ficam ocultos.
- O protocolo de envio muda para `X-Omini-Review-Policy: protected-7d-v2`; aplicativos ainda em `protected-14d-v1` recebem HTTP 426.
- Reenvio idêntico mantém idempotência. Após o prazo, novo envio recebe HTTP 409.

## Implantação segura pendente

1. Revisar o diff, executar CI e registrar baseline SQL somente leitura. Verificar backup antes do DDL.
2. Parar escritores da API de homologação em 3001.
3. Sob autorização separada, executar `20261129000000_review_window_7_days` pelo runner isolado, apenas no OminiDB de 127.0.0.1:15433, com `omini_migrator`.
4. Verificar CHECK habilitada e confiável, contagens e prazos históricos intactos.
5. Atualizar juntos o backend e o bundle no Expo para os dois aparelhos.
6. Homologar datas de novas janelas, preservação de janelas antigas, publicação no fim do prazo em fixture/relógio simulado, idempotência e HTTP 409/426. Não adulterar o relógio nem os dados do banco para antecipar o teste.

O corte original de 14 dias permanece preservado nas migrations anteriores e nas janelas históricas.
