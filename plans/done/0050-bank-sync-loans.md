# Sincronização bancária: empréstimos e financiamentos (pendências)

Pendência registrada a partir de `0049-bank-sync-investments.md`. Implementado em 2026-12-25.

## Investigação (2026-12-09, somente leitura)

- Mercado Pago: `/consents/{id}/resources` lista 7 recursos `LOAN` disponíveis. PicPay lista 18, todos indisponíveis.
- A Polp expõe `GET /consents/{id}/loans`, `GET /consents/{id}/financings`, `GET /loans/{id}` e `GET /financings/{id}` (hoje `loans` e `financings` já chegam como evento `consents` no webhook e são ignorados). O formato dos campos ainda não foi inspecionado.

## Por que não é igual a conta/cartão/investimento

- Um empréstimo remoto é um contrato com parcelas, saldo devedor, taxa e vencimentos; o sistema já tem empréstimos locais (cadastro manual, renegociação, portabilidade, vínculo com dívida e recorrência, ver `docs/business-rules.md`).
- Importar sem conciliar duplicaria contratos que o usuário já cadastrou e as parcelas pagas pela conta corrente (que já aparecem como transações importadas).

## Decisões do usuário (2026-12-25)

- Entrada automática: vincula o candidato único, cria os sem candidato e deixa pendentes só os ambíguos.
- Pagamentos só com saída no extrato; os demais ficam pendentes.
- Divergência de saldo ou parcelas: o cronograma restante segue o banco.
- Consignado: o contrato inteiro fica pendente até ser associado a uma recorrência de salário.
- Saldo zero sem liquidação: pendente, com ação para vincular a outro contrato como portabilidade.
- Contratos liquidados: criados como histórico quitado.

## Etapas

- [x] Inspecionar `loans` e `financings` em contratos reais (somente estrutura, contagens e proporções).
- [x] Modelar a conciliação e o contrato SQL (`BankSyncLoan`).
- [x] Implementar leitura, webhooks, conciliação, pendências, portabilidade, interface e docs.

## Validação pendente

- Primeira busca com contratos reais: conferir as pendências e os cronogramas criados.
- Financiamentos: nenhum contrato real disponível; mapeados pela documentação, com os mesmos campos dos empréstimos.
