# Testes backend e SQL

Integração e E2E rodam somente no CI, nunca na máquina local; localmente, use apenas os testes unitários. Os comandos abaixo são os que o CI executa.

`bun run test` na raiz executa somente os testes unitários (backend, frontend e SQL). Cada pacote também aceita `bun run test`, `bun run test:unit`, `bun run test:integration` e `bun run test:e2e`; frontend usa `bun -F frontend test:unit` (`bun test src scripts --isolate --preload ./tests/preload.ts`) e aceita filtros de caminho. Integrações, E2E e performance se recusam a rodar fora do CI. Unitários aceitam `--coverage` e não iniciam serviços. `bun run test:runner` verifica limites, classificação, relatórios, falhas de preparação e limpeza. Escolha o teste mais leve que falha quando a regra quebra: unitário, depois markup estático com `renderToStaticMarkup`, depois cenário de navegador para interação, layout, navegação e foco.

```sh
bun run test
bunx turbo run test:integration --filter=backend
bunx turbo run test --filter=sql
bunx turbo run test:unit --filter=backend -- --coverage
```

No CI, os secrets do repositório `DATABASE_TEST_URL`, `REDIS_TEST_URL` e `RABBITMQ_TEST_URL` (mapeados em `checks.yml` para `DATABASE_DEV_URL`, `REDIS_DEV_URL` e `RABBITMQ_DEV_URL`) fornecem as credenciais dedicadas `zaimu_test`, criadas por `bun run services:provision`; o runner só cria e remove recursos próprios nesses servidores, que podem ser remotos. Cada secret ausente (por exemplo, em pull requests de forks) é substituído por um container descartável. O job que contém `RabbitMqBroker.integration.test.ts` sempre usa um container RabbitMQ, porque o teste reinicia o broker.

Sem esses secrets, integrações e E2E exigem Docker funcionando e imagens `postgres:16`, `valkey/valkey:latest` (Redis compatível) e `rabbitmq:latest` já disponíveis localmente. O runner nunca baixa imagens. Ausência de Docker, imagem ou disponibilidade de serviço resulta em falha, sem ignorar testes.

O runner compartilhado em `scripts/test-runner.ts` cria containers exclusivos por execução para os serviços sem servidor configurado, publica portas dinâmicas somente em loopback e prepara bancos e namespaces separados por suíte. Portas escolhidas permanecem fixas durante reinícios do container. URLs herdadas são substituídas pelas conexões da execução; namespaces Redis e RabbitMQ também são exclusivos. Migrações que usam CLI executam em cópia temporária, preservando referências versionadas. Containers e volumes temporários são removidos no sucesso, erro e interrupção.

Prontidão tem timeout de 60 segundos, ajustável por `TEST_SERVICE_TIMEOUT_MS`. Catálogo de moedas usa um double local determinístico; snapshots cambiais dos cenários são fixtures explícitas. Outros requests HTTP externos são bloqueados. SMTP usa transporte JSON e os testes não iniciam workers de provedores.

Arquivos estão classificados explicitamente em `scripts/testing/test-manifest.json`. Ao adicionar, mover ou remover um teste, atualize o manifesto. Arquivo não classificado, classificação duplicada, dependência indisponível ou relatório com testes ignorados resulta em falha. Integrações executam em processos separados para isolar mocks, conexões e estado global. As migrações rodam uma única vez por execução, em um banco modelo; cada suíte que precisa do schema completo recebe sua própria cópia.

No CI, integrações e E2E são divididas em shards: `scripts/ci-plan.ts` cria um job a cada 150 segundos de testes (`SHARD_TARGET_SECONDS` em `scripts/testing/shards.ts`) e o runner recebe `--shard=1/3`. Os arquivos são distribuídos pela duração medida; arquivo sem medição pesa a mediana. O balanceamento é automático: cada nightly com CI aprovada publica o artefato `test-durations` com os tempos medidos e a detecção da execução seguinte o repassa a todos os shards. `scripts/testing/test-durations.json` é só o fallback de quando não há artefato; `bun run test:durations` o atualiza.

Uma suíte que falha não interrompe as seguintes: o runner executa todas e lista as que falharam no fim. O job `Script tests` roda `test:runner` em todo CI, com SOPS e age instalados, porque os scripts não pertencem a nenhum pacote afetado.

Um arquivo de teste nunca é dividido entre shards, então ele limita o tempo mínimo da CI. Regra: arquivo de integração ou E2E não passa de 75 segundos (`SLOW_FILE_SECONDS`, metade de um shard); acima disso, divida-o por assunto em vários arquivos e classifique cada um no manifesto. Cada job da CI, inclusive em pull requests, mede os arquivos, lista os mais lentos no resumo e emite um aviso para os que passam do limite. É aviso e não falha, porque um runner sobrecarregado também deixa o arquivo lento. Confirmado em duas medições, o Claude Code abre um pull request com a divisão ([guia](development/ai.md#splitting-slow-test-files)).

Execução direta de testes que exigem serviços falha sem fixture validada do runner. Use o comando do pacote em vez de configurar URLs de bancos ou brokers compartilhados. Nunca aplique fixtures em ambientes de desenvolvimento ou produção.

O pre-commit executa os unitários backend e frontend afetados pelos arquivos alterados e os testes dos pacotes `finance`, `observability` e `polp-api` alterados, além das verificações de tipos e formatação. Alterações no runner também verificam `scripts/tsconfig.json`. CI executa unitários, integrações e E2E dos pacotes afetados em pull requests e em cada push na `main`; o release stable não repete testes, pois só aceita commits cuja execução nightly passou na CI. CI roda as categorias sem restrição por branch; os únicos secrets de serviços são as credenciais `zaimu_test` opcionais. Jobs CI preparam imagens locais antes de chamar o mesmo runner; migrações são verificadas pela suíte SQL descartável.

## Verificação local - 08/10/2026

`bun run test` passou com 403 testes: 364 backend, 28 SQL e 11 regressões do runner. Zero falhas, skips ou testes pendentes. Migrações CLI percorreram as 27 etapas em cópias temporárias; E2E SQL verificou precisão monetária e views finais.

Uma execução completa e uma execução backend de integração passaram simultaneamente (403 e 44 testes), com containers, bancos, Redis e RabbitMQ exclusivos. Nenhum container de teste permaneceu após conclusão. Regressões verificaram Docker/imagem ausentes, timeout, interrupção, destinos externos, classificação incompleta e relatório ignorado. Hooks normais, tipos de backend/SQL/runner e build backend passaram. SQL não define tarefa de build; emissão do contrato passou no grafo de build afetado.

## Navegador

`bun run test:browser` gera antes o cliente da API e o contrato SQL (dependência no Turbo) e executa os cenários funcionais de `frontend/tests/browser` em Chromium headless, com um único servidor Vite e requisições externas interceptadas. Sem nomes, o script roda só os cenários que os arquivos alterados alcançam: um cenário depende dos módulos que importa, das páginas de fixture que abre, das rotas que visita e dos modais que declara em `covers()`, então um componente compartilhado roda todas as páginas e componentes que o usam e mais nada. No CI os arquivos alterados vêm de `BROWSER_CHANGED_FILES`; localmente são a árvore de trabalho e os commits da branch desde `main`/`master`. Nomeie os arquivos para escolher à mão (`bun run test:browser toasts.spec.ts`, ou `bun -F frontend test:browser toasts.spec.ts`); `--all` roda a suíte inteira e `--headed` abre a janela. O servidor de cada configuração Playwright lê a porta de `BROWSER_PORT` (com o valor atual como padrão), para execuções simultâneas não colidirem. Exige `bunx playwright install chromium` (ou `BROWSER_CHROMIUM_PATH`).

No CI, o job `browser plan` gera as fontes uma vez e conta os cenários selecionados; cada shard recebe até 45 (`TESTS_PER_SHARD` em `frontend/scripts/browser-selection.ts`, cerca de cinco minutos), executa `test:browser --shard=1/5` e guarda os traces das falhas no artefato `browser-traces-*`.

## Performance do frontend

`bun run test:performance` gera as mesmas fontes e executa os orçamentos de `frontend/tests/performance/budgets.spec.ts` em Chromium headless, no modo visitante com rede fechada. O CI roda a suíte quando o frontend é afetado. Os orçamentos contam em vez de cronometrar, então não dependem da máquina:

- tela carregada sem animação infinita (inclusive placeholder que nunca sai) nem animação de propriedade de layout;
- sem `backdrop-filter` em conteúdo que rola, apenas em camadas flutuantes (`fixed`/`sticky`);
- menos de 4000 nós no DOM por tela, em 1440x900 e 390x844, para todas as telas visitáveis no modo visitante (principal, secundárias, públicas e de autenticação; as administrativas exigem identidade de administrador e ficam fora);
- limite de commits do React por interação;
- sessão longa com 50 trocas de aba, 50 aberturas e fechamentos de diálogo e 50 idas e voltas do background sem acumular DOM, diálogos ou overlays montados, listeners, requisições de dados, travamento de rolagem ou heap acima do orçamento.

Uma tela ou interação nova entra nas listas do próprio spec. Ao elevar um limite, registre o motivo no commit.

Diagnóstico, fora do CI: `performance:frames` mede CPU de renderer e GPU e intervalo entre quadros por tela (precisa de janela e GPU; `FRAME_COST_VARIANTS=all` desliga um efeito por vez para atribuir o custo) e `performance:render` lista componentes e origens de cada renderização.
