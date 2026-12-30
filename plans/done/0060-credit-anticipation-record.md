# 0060 — Registro próprio de antecipação de parcelas

Status: código completo. Pendente: execução dos testes de integração no CI, com a migração.

## Objetivo

Guardar a antecipação como um fato próprio (`CreditAnticipationRecord`), vinculado ao crédito quando ele chega, sem
convertê-la em reembolso. Antes dele, a antecipação só existia como datas de parcelas alteradas.

## Decisões

- O registro guarda compra, data, fatura de destino, parcelas movidas com as datas originais, `externalId` e `refundId`
  opcional. O crédito vinculado pode ser desconto ou reembolso integral; excluir o reembolso só desfaz o vínculo.
- As datas das parcelas continuam sendo a fonte do cálculo. O registro não altera nenhum valor de fatura.
- Só entra no registro a parcela que de fato mudou de fatura.
- Antecipações anteriores não são reconstruídas: as datas originais não foram guardadas.
- `anticipations` é opcional no livro, para aceitar livros locais e aplicativos anteriores.
- Mover a compra de cartão remove o registro, porque o calendário das parcelas é refeito.

## Etapas

- [x] Tabela, migração e gatilho de titularidade.
- [x] Livro: registrar, vincular, limpar, salvar e carregar; transferência de conta.
- [x] Importação, revisão de reembolso e conciliação usando o registro.
- [x] Sincronização entre dispositivos e modo visitante.

## Fora do escopo

Desfazer a antecipação e exibi-la na fatura. O registro já guarda o necessário para ambos.
