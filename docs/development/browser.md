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

# custom script
bun run browser -- bun /tmp/capture.ts
```

The workspace scripts already use it: `bun -F frontend test:browser` and
`bun -F frontend test:performance` run inside the budget.

## What the wrapper enforces

- **One guaranteed slot at a time across the machine** (default): the run queues with a message
  until every guaranteed slot is free, rather than competing with other sessions.
- **Leeway from real headroom**: when every guaranteed slot is busy, the wrapper may open one
  extra run (`BROWSER_BUDGET_LEEWAY_SLOTS`, default 1) only while the machine has enough free
  memory and idle CPU (`BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB`, default 4096, and
  `BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU`, default 1). Under memory or CPU pressure the leeway
  is denied and the run keeps waiting, so contention degrades the queue instead of the gateway.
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

## Lighter alternatives

Use Playwright for what actually needs a browser: interaction, layout, focus and keyboard
behavior, navigation, screenshots and real browser APIs. Run everything else through the
project's plain test runner, outside this budget:

- pure functions, formatters, validators and state reducers as unit tests;
- component markup and small presentational helpers with `bun test` and
  `renderToStaticMarkup` when the project has a frontend test setup;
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
the entrypoint. If a CI job needs more Playwright workers, set `BROWSER_BUDGET_WORKERS` and
`BROWSER_BUDGET_SLOTS` in that job's environment instead of bypassing the wrapper.
