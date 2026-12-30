# 0059 — Toda tela e todo diálogo com teste de navegador

Status: plano inicial, a expandir pelo agente que o executar. Nada implementado. Independente de
[0057](0057-api-route-and-access-checks.md) e [0058](0058-mandatory-test-coverage.md).

## Objetivo

Tela ou diálogo sem teste de navegador falha a execução. As respostas simuladas ficam presas ao contrato da API: se ela
mudar e a simulação não, o teste falha.

## Relação com o [0019](0019-test-suites-and-coverage.md)

O 0019 define o que cada componente e jornada precisa provar no frontend. Este plano só acrescenta o verificador, a API
simulada presa ao contrato e o app inteiro sobre a build. Não repetir cenários já cobertos por ele.

## Estado medido (commit `49e686c6`)

- 35 destinos em `routeTree.gen.ts`, incluindo layouts com filhos. 84 arquivos com `Modal`, `Dialog`, `Sheet` ou
  `Drawer` no nome.
- 33 specs em `frontend/tests/browser`, a maioria sobre componentes em páginas de fixture.

## Referência

`~/Projects/@jb/sim-delivery`, commit `4ab3d27e`: `frontend/scripts/screen-coverage.ts` (verificador),
`frontend/tests/browser/support/` (`app.ts`, `coverage.ts`, `api/` com estado e contrato),
`frontend/scripts/test-browser.ts` (build publicada) e `plans/done/0023-frontend-screen-tests.md`.

## A decidir na expansão

- Manter as fixtures existentes: servem para componentes difíceis de alcançar. As telas passam a abrir o app inteiro.
- O modo visitante precisa dos mesmos cenários sem API, com os dados locais.
- Quais diálogos exigem cobertura própria e quais contam pela tela que os abre.

## Épocas

- [ ] Expandir: inventário de telas e diálogos, e o que os specs atuais já provam.
- [ ] Verificador com lista de pendências, um arquivo por área.
- [ ] App inteiro sobre a build, API simulada com estado e validação pelos schemas gerados.
- [ ] Verificações comuns: console, requisição não prevista e rolagem horizontal, em computador e celular.
- [ ] Cobrir por área, conectado e visitante. Remover o suporte à lista de pendências.

## Cuidados aprendidos

- Navegador só por `scripts/browser-budget.ts`: um processo por vez na máquina. Uma suíte de 820 testes levou 30 min.
- Esperar o foco entrar no diálogo antes de Esc ou Enter.
- `dnd-kit` engole todo clique por 50 ms depois de soltar um item.
- Medir posição só com a animação parada.
- Seletores por papel e texto visível; sem comparação de pixels.
