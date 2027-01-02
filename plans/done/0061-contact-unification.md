# 0061 — Contato como raiz de conhecidos, compartilhamento e dívidas

## Contexto

`Contact`, `DataShare` e `DebtConnection` eram relações paralelas entre o mesmo par de usuários, ligadas só por colunas de par e por sincronização em código (aceite, apelidos e remoção parcial). A relação agora é uma única linha de `Contact` por par, reutilizada no ciclo de vida inteiro: compartilhamentos e conexões de dívida pertencem a ela, o apelido vive só nela e remover o contato encerra compartilhamentos e sincronização de dívida preservando o histórico.

## Decisões

- `Contact` é a raiz do par não ordenado (`PENDING | ACCEPTED | DECLINED | REVOKED`), com convite direto pendente próprio e apelidos exclusivos.
- `DataShare` e `DebtConnection` têm `contactId` obrigatório; `DebtPerson.contactId` substitui `connectionId`; `DebtConnectionStatus` ganha `ENDED`.
- Guarda SQL `zaimu_contact_child_guard` valida o par; `Contact_pair_key` mantém uma linha por par; o nome local de `DebtPerson` vale só para pessoas sem contato, e o nome exibido é derivado do contato.
- Remover o contato revoga compartilhamentos ativos, marca a conexão como `ENDED`, o contato como `REVOKED` e mantém eventos e histórico; reconvidar reutiliza a mesma linha.
- Conhecidos é o hub de status e ações de compartilhamento e dívida; o convite de dívida também pode partir do contato.

## Progresso

- [x] `feat(sql)`: contrato, migration `20270102T0551_contact_unification` (backfill, FKs, índices, trigger/check, `ENDED`), snapshot e script de fixture.
- [x] `feat(backend)`: `contacts.ts` como dono do ciclo do par, remoção dos syncs de apelido, compartilhamento e dívidas com `contactId`, nome derivado, consistência/sync/DTOs e rota `POST /debts/contacts/:contactId/invite`.
- [x] `feat(frontend)`: SDK regenerado, Conhecidos com estado e ações de dívida, textos de apelido/remoção, fixtures e especificação de browser.
- [x] `docs`: regras de negócio e de engenharia atualizadas; plano arquivado.

## Validação pendente

- Testes de integração/E2E atualizados e commitados, ainda não executados localmente (rodam no CI): `sharing/tests/contacts.integration.test.ts`, `data-shares.integration.test.ts`, `debts/tests/debt-event-page.integration.test.ts`, `transactions/tests/contact-transfer-debt.integration.test.ts`, `debt-share-mirror.integration.test.ts` e `packages/sql/tests/data-sharing.integration.test.ts`; os fixtures legados usam gatilho auxiliar de fixture em `data-sharing.sql` para preencher `contactId` ausente.
- Capturas de browser de Conhecidos em 761px e 390px (ativo, dívida pendente, aceita e encerrado) conferidas em `/tmp/zaimu-sharing-shots`.
