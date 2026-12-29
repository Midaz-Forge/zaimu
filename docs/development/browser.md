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

- **One slot at a time across the machine** (default): the run queues with a message until every
  slot is free, rather than competing with other sessions.
- **CPU ceiling**: the process tree is pinned to the last `BROWSER_BUDGET_CPUS` allowed CPUs
  (default 2), at idle IO priority and nice 19, so the gateway and agents keep the remaining
  cores.
- **Worker cap**: Playwright `test` runs are forced to `--workers=<BROWSER_BUDGET_WORKERS>`
  (default 1); any `--workers`/`-j` in the command is replaced, and `PLAYWRIGHT_WORKERS` is
  exported for configs that read it.
- **Cleanup**: the whole process group is killed when the command ends, fails or the wrapper
  receives `SIGINT`/`SIGTERM`/`SIGHUP`, so no headless Chromium outlives the run.
- **Nesting is free**: a budgeted script that invokes the wrapper again passes through
  (`BROWSER_BUDGET_HELD=1`) instead of deadlocking on its own slot.

Locks live in `${BROWSER_BUDGET_DIR:-${XDG_RUNTIME_DIR:-/tmp}/agent-browser-budget}`, so they are
shared by every project and agent session on the machine.

## Overrides

| Variable                 | Default     | Purpose                                         |
| ------------------------ | ----------- | ----------------------------------------------- |
| `BROWSER_BUDGET_SLOTS`   | `1`         | Concurrent browser runs allowed on the machine. |
| `BROWSER_BUDGET_CPUS`    | `2`         | CPUs the browser process tree may use.          |
| `BROWSER_BUDGET_WORKERS` | `1`         | Playwright workers per run.                     |
| `BROWSER_BUDGET_WAIT_MS` | `1800000`   | Maximum time to wait in the queue (30 minutes). |
| `BROWSER_BUDGET_DIR`     | runtime dir | Lock directory (mostly for tests).              |

Raise them only on a dedicated machine or inside CI; on a workstation shared with a gateway and
other agents, leave the defaults.

## CI

CI runners are dedicated, so the wrapper is harmless there; keep `bun -F frontend test:browser` as
the entrypoint. If a CI job needs more Playwright workers, set `BROWSER_BUDGET_WORKERS` and
`BROWSER_BUDGET_SLOTS` in that job's environment instead of bypassing the wrapper.
