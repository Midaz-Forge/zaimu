# 0058 — Cobertura obrigatória das regras de negócio

Status: plano inicial, a expandir pelo agente que o executar. Nada implementado. Depois do
[0057](0057-api-route-and-access-checks.md); independente do [0059](0059-screen-and-dialog-checks.md).

## Objetivo

Todo arquivo de regra de negócio com 100% de linhas e funções, por testes que falham quando a regra quebra. O CI recusa
queda. Hoje `--coverage` é opcional e não reprova nada.

## Relação com o [0019](0019-test-suites-and-coverage.md)

O 0019 manda retirar metas de linhas e funções e a consolidação de LCOV. **O usuário decidiu o contrário em 2026-12-29:**
cobertura obrigatória. Esta decisão substitui só esse ponto. A matriz de cenários do 0019 continua valendo: 100% de linhas
não prova composição, fuso nem jornada. Confirmar com o usuário também a restrição do 0019 a testes unitários, que a
cobertura precisa usar, e atualizar o 0019 na expansão.

## Estado medido (commit `49e686c6`)

- 220 arquivos em `backend/src/modules/**/application/`, sem testes e `index.ts`; 96 em `domain/`.
- 209 arquivos de testes unitários e 96 de integração no backend. **A cobertura atual não foi medida.**

## Referência

`~/Projects/@jb/sim-delivery`, commit `4ab3d27e`: `scripts/check-coverage.ts`, `scripts/testing/coverage.ts`,
`scripts/tests/coverage.integration.test.ts` e `plans/done/0021-use-case-coverage.md`. O commit `72e9d392` tem a versão
com lista de pendências, necessária para adotar aos poucos.

## A decidir na expansão

- Escopo: `application/` com certeza; recomendo incluir `domain/` e `packages/finance`, onde estão os cálculos.
- Como somar cobertura entre shards: cada um publica o lcov e um job final junta e confere.
- Custo no CI: medir antes de ligar.

## Épocas

- [ ] Expandir: medir a cobertura real por arquivo e fechar o escopo com o usuário.
- [ ] Verificador com lista de pendências que só diminui. Os arquivos são listados a partir do disco.
- [ ] Junção entre shards e job obrigatório no CI.
- [ ] Zerar a lista por módulo, dinheiro primeiro. Remover o suporte a ela.

## Cuidados aprendidos

- O lcov do Bun omite arquivos nunca carregados e não mede ramos: `a ?? b` conta como coberto com um lado só.
- O resultado muda com a versão do Bun: conferir na do CI e na local.
- Funções só somam dentro de um mesmo processo; as linhas somam entre processos.
- Proibir atalhos: comentário de exclusão, teste sem asserção ou que só confere que o mock foi chamado.
- Quebrar a regra e ver o teste cair antes de cada commit.
