# Browser budget

Headless Chromium is expensive: one Playwright worker spawns a browser, a GPU process, a
utilities process and renderers, and a suite with several workers multiplies that. When many
agent sessions run browser checks at once, the machine saturates, the local LLM gateway stops
answering and every session stalls. `scripts/browser-budget.ts` is the single gate for browser
work on a machine, shared by every checkout and every session.

## Run a browser command

Never call `playwright` or launch Chromium directly. Prefix the command with the wrapper:

```bash
# from the repository root
bun run browser -- bunx --no-install playwright test

# Playwright specs, screenshots or any ad-hoc browser script, from frontend/
bun ../scripts/browser-budget.ts bunx --no-install playwright test --config playwright.browser.config.ts

# waits and durations of the last runs
bun run browser --stats

# custom script
bun run browser -- bun /tmp/capture.ts
```

A hook of both agents (`scripts/agent-hooks/block-unbudgeted-browser.ts`) refuses direct calls.

The workspace scripts already use the wrapper: `bun -F frontend test:browser <spec name>` and
`bun -F frontend test:performance` run inside the budget.

## What the wrapper enforces

- **One guaranteed slot at a time across the machine** (default): the run queues with a message
  until every guaranteed slot is free, rather than competing with other sessions.
- **Leeway from real headroom**: when every guaranteed slot is busy, the wrapper may open one
  extra run (`BROWSER_BUDGET_LEEWAY_SLOTS`, default 1) only while the machine has enough free
  memory and idle CPU (`BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB`, default 4096, and
  `BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU`, default 1). Under memory or CPU pressure the leeway
  is denied and the run keeps waiting, so contention degrades the queue instead of the gateway.
- **Order of arrival**: waiting runs start in the order they came; one that is killed loses its place.
- **One port per run**: `BROWSER_PORT` (5189 plus the slot) is for the server a Playwright config starts, so simultaneous
  runs, also of different projects, never ask for the same one. Configs must read it instead of fixing a port.
- **CPU ceiling**: the process tree is pinned to `BROWSER_BUDGET_CPUS` allowed CPUs (default 2),
  a different slice per slot so concurrent leeway runs do not share the same cores, at idle IO
  priority and nice 19.
- **Worker cap**: Playwright `test` runs are forced to `--workers=<BROWSER_BUDGET_WORKERS>`
  (default 1); any `--workers`/`-j` in the command is replaced, and `PLAYWRIGHT_WORKERS` is
  exported for configs that read it.
- **No slot for metadata**: Playwright `test --list`, `--help` and `--version` launch no browser
  and run directly. Do not wrap builds, codegen or plain unit tests in the budget at all.
- **Cleanup**: the whole process group is killed when the command ends, fails or the wrapper
  receives `SIGINT`/`SIGTERM`/`SIGHUP`, so no headless Chromium outlives the run.
- **Nesting is free**: a budgeted script that invokes the wrapper again passes through
  (`BROWSER_BUDGET_HELD=1`) instead of deadlocking on its own slot.

Locks live in `${BROWSER_BUDGET_DIR:-${XDG_RUNTIME_DIR:-/tmp}/agent-browser-budget}`, so they are
shared by every project and agent session on the machine.

## Heavy work without a browser

Builds use `bun scripts/machine-budget.ts <command>`, a separate pool on the same machine. One command always runs, and
more start while there is free memory and idle CPU, up to one for every two CPUs. CI runs the command directly.

| Variable                        | Default      | Purpose                                                       |
| ------------------------------- | ------------ | ------------------------------------------------------------- |
| `HEAVY_BUDGET_LEEWAY_SLOTS`     | CPUs / 2 - 1 | Most commands beyond the first, while the machine has room.   |
| `HEAVY_BUDGET_MIN_MEMORY_MB`    | `4096`       | Free memory required to start one more.                       |
| `HEAVY_BUDGET_MAX_LOAD_PER_CPU` | `1`          | Maximum 1-minute load per CPU to start one more.              |
| `HEAVY_BUDGET_SETTLE_MS`        | `15000`      | Pause between two extra ones, for the load to become visible. |
| `HEAVY_BUDGET_WAIT_MS`          | `1800000`    | Maximum time to wait in the queue.                            |

## Lighter alternatives

Use Playwright for what actually needs a browser: interaction, layout, focus and keyboard
behavior, navigation, screenshots and real browser APIs. Run everything else through the
project's plain test runner, outside this budget:

- pure functions, formatters, validators and state reducers as unit tests;
- component markup and small presentational helpers with `renderToStaticMarkup`, in `bun -F frontend test:unit`;
- contract, schema and data-mapping checks as backend/package unit tests;
- builds, SDK generation, linting and type checks as their own commands.

Wrapping a browserless command in `browser-budget.ts` only burns a queue slot. If a step never
starts Chromium, it does not belong behind the wrapper.

## Overrides

| Variable                                 | Default     | Purpose                                                 |
| ---------------------------------------- | ----------- | ------------------------------------------------------- |
| `BROWSER_BUDGET_SLOTS`                   | `1`         | Guaranteed concurrent browser runs on the machine.      |
| `BROWSER_BUDGET_LEEWAY_SLOTS`            | `1`         | Extra runs allowed only while memory and CPU have room. |
| `BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB`    | `4096`      | Free memory required to open a leeway run.              |
| `BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU` | `1`         | Maximum 1-minute load per CPU to open a leeway run.     |
| `BROWSER_BUDGET_CPUS`                    | `2`         | CPUs the browser process tree may use (per slot).       |
| `BROWSER_BUDGET_WORKERS`                 | `1`         | Playwright workers per run.                             |
| `BROWSER_BUDGET_WAIT_MS`                 | `1800000`   | Maximum time to wait in the queue (30 minutes).         |
| `BROWSER_BUDGET_DIR`                     | runtime dir | Lock directory (mostly for tests).                      |

Raise them only on a dedicated machine or inside CI; on a workstation shared with a gateway and
other agents, leave the defaults.

## CI

CI runners are dedicated, so the wrapper is harmless there; keep `bun -F frontend test:browser` as
the entrypoint. Without named specs it runs only the scenarios the changed files reach
(`frontend/scripts/browser-affected.ts`): a scenario depends on the modules it imports, the fixture pages it opens,
the routes it visits and the modals its `covers()` declares, so a shared component runs every page and component
scenario that uses it and nothing else. CI passes the changed files through `BROWSER_CHANGED_FILES`; locally they are
the working tree and the branch commits since `main`/`master`; `--all` runs everything and named specs or a `-g`
filter select explicitly. The `browser plan` job counts the
selected scenarios and splits them in shards of up to 45, each in its own runner. If a CI job needs more Playwright workers, set `BROWSER_BUDGET_WORKERS` and
`BROWSER_BUDGET_SLOTS` in that job's environment instead of bypassing the wrapper.
