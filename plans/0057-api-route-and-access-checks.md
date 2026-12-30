# 0057 — Toda rota da API testada, com matriz de acesso

Status: plano inicial, a expandir pelo agente que o executar. Nada implementado. Conjunto:
[0058](0058-mandatory-test-coverage.md) e [0059](0059-screen-and-dialog-checks.md). Este é o primeiro.

## Objetivo

A execução dos testes falha se alguma operação da API não tiver, por HTTP, um sucesso e uma recusa testados, ou se o
acesso real for diferente do documentado.

## Relação com o [0019](0019-test-suites-and-coverage.md)

O 0019 continua aberto e define os contratos HTTP e cenários por módulo que valem como teste. Este plano só acrescenta o
verificador e a matriz de acesso. Na expansão, marcar o que o 0019 já cobriu e não repetir cenários.

## Estado medido (commit `49e686c6`)

- 317 operações no `backend/out/openapi.json` local, que pode estar desatualizado: gerar de novo antes de começar.
  Maiores: `financial-institutions` 28, `credit-cards` 26, `loans` 26, `admin` 19, `debts` 19.
- 96 arquivos de integração. Não foi medido quantas operações eles já exercitam por HTTP.

## Referência

`~/Projects/@jb/sim-delivery`, commit `4ab3d27e` (só local até haver push):

| Peça                                                                   | Arquivo                                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Verificador de rotas e seus testes                                     | `scripts/testing/operations.ts`, `scripts/tests/operations.integration.test.ts` |
| Cliente com login real, registro das operações e validação do contrato | `backend/tests/support/{api,schema}.ts`                                         |
| Servidor que recusa endereço externo                                   | `backend/tests/support/{server,fakes,outside,loopback}.ts`                      |
| Matriz de permissões                                                   | `backend/tests/api/permissions.integration.test.ts`                             |

O template (`~/Projects/ts-monorepo`) está recebendo uma versão genérica. Se já tiver chegado lá, partir dela.

## Diferenças do Zaimu a respeitar

- O acesso aqui não é por cargo, e sim por dono, compartilhamento, administrador e sem sessão. A matriz precisa dessas
  colunas. Já existe `backend/src/modules/auth/tests/shared-permissions.integration.test.ts`: ampliar, não duplicar.
- O modo visitante roda no navegador; não é coluna da API.
- O runner já tem manifesto, shards e banco modelo. O verificador precisa somar os registros de **todos** os shards.
- `POST /batch` e `/sync` executam outras operações: decidir se contam como exercício delas.

## Épocas

- [ ] Expandir este plano: medir operações já exercitadas, tabela de acesso esperada e exceções candidatas.
- [ ] Verificador com lista de pendências que só diminui, um arquivo por módulo, e soma entre shards no CI.
- [ ] Matriz de acesso escrita a partir da documentação, nunca do código. Divergência: listar e perguntar ao usuário.
- [ ] Cobrir os módulos, começando por dinheiro: contas, transações, cartões, empréstimos, dívidas, sincronização.
- [ ] Remover o suporte à lista de pendências.

## Cuidados aprendidos

- Escrever a expectativa a partir do código só confirma o código.
- Sem endereço falso explícito, o servidor de teste pode usar o provedor real: recusar iniciar.
- Bun 1.3 só envia os cabeçalhos de um SSE com os primeiros bytes; sem eles o teste espera o heartbeat.
- Provar o verificador: tirar um teste e desligar a checagem de dono precisam derrubar a execução.
