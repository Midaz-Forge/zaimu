# 0062 — Resgate de pontos com taxa variável por uso

## Contexto

Programas de pontos (como os do Banco Inter) não têm taxa fixa: o valor do ponto varia por uso (pagar fatura, dinheiro em conta, transferência para programa aéreo, produto). O domínio já registrava os dois lados em transferências e pagamentos de fatura (`conversionSource = POINTS`), mas não havia um fluxo próprio de resgate, nem programa/destino, valor de referência, bônus de transferência ou unidade nomeada para contas de pontos.

## Decisões

- Resgate é um tipo de operação próprio ("Resgate") no modal de nova transação, sempre com conta de pontos como origem e nunca recorrente; quatro tipos: pagar fatura (reaproveita o pagamento de fatura com `paymentAmount`), dinheiro em conta (transferência para conta monetária), milhas/programa (saída com programa + unidades recebidas, ou transferência para outra conta de pontos sua com as unidades no destino) e produto/serviço/gift card (saída com programa opcional).
- Bônus de transferência registra os dois lados: pontos gastos e unidades recebidas.
- Resgates para programa externo e produto aceitam valor de referência opcional, com moeda fiduciária escolhida por resgate (padrão: moeda de referência da conta).
- Programas ficam em catálogo global mantido pelo admin; o usuário cria programas que usa na hora e viram sugestão para o catálogo (admin aprova ou rejeita).
- Conta de pontos ganha unidade nomeada (nome e símbolo, juntos; padrão pontos/pts).
- Patrimonial, sem dupla contagem: pontos com conversão entram no patrimônio; o resgate só move valor e não cria receita/despesa.
- Edição, exclusão e estorno seguem a regra de transação comum; deletar a transação apaga o resgate por cascata.
- Importação/sincronização deve sugerir resgates na revisão, nunca criá-los automaticamente.
- A conta de pontos mostra resumo de resgates (total e total por tipo, média do valor de referência por ponto).

## Progresso

- [x] `feat(sql)`: migration `20270102T0741_points_redemption` (`RewardsProgram`, `PointsRedemption`, enums de tipo/status/kind, `RewardsAccount.unitName`/`unitSymbol`), contrato e snapshot.
- [x] `feat(backend)`: programas e sugestões (rotas e revisão admin), resgate via `POST`/`PATCH /transactions` com `assertPointsRedemption` e cascata, resumo `GET /points-redemptions/summary`, `GET /points-redemptions/by-transaction/:id`, unidade nomeada em contas/sync, DTOs e testes unitários de domínio.
- [x] `feat(frontend)`: SDK regenerado, tipo "Resgate" no modal de nova transação (`RedemptionFlow`), edição de metadados do resgate, unidade nomeada no cadastro/exibição e formatação de pontos, resumo de resgates na conta de pontos, tela admin de programas e sugestões; fixtures e especificações de browser.
- [x] `docs`: regras de negócio e de engenharia atualizadas.
- [ ] **Pendente — sugestão de resgate na importação/sincronização de fatura**: o pipeline de itens de fatura (`packages/finance/src/statement-parsing` e `credit-card-imports`) ainda descarta linhas "Resgate pontos" como pagamento de fatura e não possui modelo próprio de item sugerido; requer item de revisão dedicado (novo tipo/campo no item e confirmação criando o resgate) antes de habilitar.

## Validação pendente

- Testes de integração/HTTP do backend (criação/edição/exclusão de resgate, pagamento de fatura, resumo, programas e sugestões, sync de unidade) e os testes de migração SQL ainda não executados localmente; rodam no CI.
- Capturas de browser em `/tmp/zaimu-redemption-shots` (resgate de fatura e milhas, 1280 e 390) e `/tmp/zaimu-admin-rewards-programs-*.png`; conferir após a primeira execução local.
