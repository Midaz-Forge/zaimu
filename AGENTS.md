# Agent Guidelines

> Single source of truth for every coding agent (Codex, Claude Code, others). Rules specific to a package or app live in that directory's own `AGENTS.md`; repeatable procedures live in skills under `.agents/skills/` (symlinked into `.claude/skills/`); hooks share one script in `scripts/agent-hooks/` wired per agent. Add new agent configuration to these shared locations, never to an agent-specific one.

## Read first

- [`docs/business-rules.md`](docs/business-rules.md): product/domain rules.
- [`docs/engineering-rules.md`](docs/engineering-rules.md): Zaimu stack, shared components and infrastructure invariants. Read before implementation or review.
- **Nested `AGENTS.md` files.** Agents are normally started from the repository root, where nested files are not guaranteed to load. Before reading or editing anything in a directory, read every `AGENTS.md` between the repository root and that directory that you have not read yet, whatever the directory is called. List them with `git ls-files '*AGENTS.md'`. Their rules add to this file and win on conflicts inside their directory.
- Keep this file for workflow and cross-package rules. Do not copy domain examples or nonexistent paths from another project; instructions must name real scripts, hooks, paths and components.

## Solutions database (shared across projects)

Machine-global catalogue of reusable solutions in `~/.agents/solutions/` (public APIs, the user's `@hyoretsu/*` packages, libraries, frameworks such as WXT for browser extensions or Tauri). It lives outside every repository, so it is available in all projects and sessions of both agents. Format and maintenance rules: `~/.agents/solutions/README.md`.

- **Consult before building.** Before writing a client for an external service, util, hook or component, or choosing a library/framework, run `bun ~/.agents/solutions/cli.ts search <terms>` (then `show <name>`). When a match is an installable package (`@hyoretsu/*` or other), install it and use it rather than reimplementing the same pattern locally. Only reimplement when the entry's limits rule it out or no package exists. Say which entry you used or why none fit.
- **Mind `status` and `checked`.** `verified` was exercised by hand and `seen-in-use` comes from a project's code; both are dated. Confirm an old or `unverified` entry with one read-only request or the package source before relying on it. Respect each API's stated usage policy (rate limits, identifying client name) and never send project or user details to those services.
- **Keep it current.** When you verify an API or library, find a limit, or catch a wrong entry, update that entry (or add one), then run `bun ~/.agents/solutions/cli.ts check-public && bun ~/.agents/solutions/cli.ts index` (the repository is public: no local paths, secrets or private data, and every entry ends with a sanitized `## Example` block). One entry per solution.

## Skills

Load the matching skill before starting that kind of task:

| Skill                      | When                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `task-worktree`            | Local sessions: start any implementation task in an isolated worktree and integrate it back. |
| `ui-screenshot-validation` | Any interface change, before reporting completion.                                           |
| `backend-endpoint-sdk`     | Adding or changing an endpoint, DTO or response; regenerating the frontend SDK.              |
| `tanstack-route-files`     | Adding, moving or renaming files under `frontend/src/routes`.                                |

## Local boundary (local sessions)

When running on the user's machine, never perform an action whose effect leaves it unless the user explicitly asks for that specific action:

- `git push`, creating/updating PRs, pushing tags.
- Migrations, schema pushes, seeds or any command against a remote/shared/external database.
- Triggering CI/CD, deploys or remote jobs; publishing packages; mutating external services.

Local work is fine: edit files, run local builds/tests, commit locally. If a task needs to cross the boundary, describe the exact command and ask first.

- **Local-state OpenTofu:** when changing an OpenTofu configuration whose state file (`terraform.tfstate`) is tracked in Git, apply it (using the project's wrapper script if one exists, otherwise `tofu apply`) and include the updated state file in the same commit. This is an explicit exception to the Local boundary rule above; remote-state configurations (e.g. S3/R2 backends applied by CI) remain subject to the Local boundary.

Cloud/remote sessions have an ephemeral container and cannot rely on the user pushing: follow the environment's own instructions (push the designated branch, open a draft PR). Never run migrations against a remote/shared database from any session without explicit authorization.

- Before any command that changes a database schema or data, confirm the host of the URL it will use is local; a database called "dev" may be remote.
- Never print environment values: no `env`, `printenv` or text pipelines over them (the continuation lines of a multi-line secret leak). List names with `bun -e 'console.log(Object.keys(process.env))'`, check presence by key name, and pipe decrypted output only into scripts that print booleans or counts.
- Always integrate finished commits into the original branch, even when a running local dev stack then applies their migration to the dev database; report that it gets applied. This does not cover running migrations by hand, production, push or deploy.

## Parallel work

Always do in parallel whatever can be done in parallel: issue independent tool calls (reads, searches, shell commands) in one batch and delegate independent subtasks to concurrent subagents. Serialize only when a step needs another step's output or when steps would contend for the same files, locks or git index.

Delegate unrelated tasks to subagents: when a request contains tasks with no dependency on each other (different projects, packages or concerns), hand each one to its own subagent and launch them concurrently in a single batch instead of working through them one by one in the main session. Give every subagent a self-contained prompt with the context it needs, keep file ownership disjoint, and verify and integrate their results yourself.

## Optimization

When a clearly more optimized way to do something exists, do it, whether or not the cost it removes is the measured bottleneck. Do not skip a better algorithm, batching, fewer round trips or less repeated work because the time is spent elsewhere or because the current version is "fast enough". Preserve behavior exactly, cover the equivalence with tests where the project has them, and say in the final report what was optimized.

## Deprecation warnings

Always fix deprecation warnings, wherever they appear (CI annotations, GitHub Actions runtimes and inputs, builds, package installs, tools, runtime logs), including pre-existing ones and ones unrelated to the current task. Never leave them for later, only report them, or silence them.

- Move to the supported replacement (current major, renamed input or API) after reading its breaking changes; do not stop at the first version that hides the warning.
- Search for every other use of the same deprecated item and fix them all together, including the shared repositories the project consumes (for example `hyoretsu/gh-actions`), then propagate through the template to every listed project.
- Commit the fix on its own. When no supported replacement exists yet, say so and name what blocks it.
- External GitHub Actions are pinned by commit SHA with the major in a comment; `scripts/tests/workflow-actions.integration.test.ts` rejects majors that run on a deprecated Node.js runtime. When a runtime is deprecated, raise the minimum majors there.

## Helper scripts and CLIs

When a task needs a fixed sequence of commands, environment preparation (credentials, secrets, passphrases, directory changes, flags) or is something you or the user will run again, build a small script or CLI for it instead of documenting a multi-step shell recipe or asking the user to retype commands. This is not limited to infrastructure: any repeated or error-prone procedure qualifies (bootstrap, releases, data fixes, local setup, diagnostics).

- Put it in `scripts/` (kebab-case, Bun/TypeScript), expose it as a root `package.json` script, and keep it thin: reuse existing wrappers (for example `scripts/with-secrets.ts`) and pass unknown arguments through to the underlying tool.
- Give it a usage header and one command per intent (`init`, `plan`, `apply`, ...); document that one command in the relevant guide under `docs/development/` instead of the expanded recipe.
- It never widens permissions: secrets still come from SOPS or the machine environment and are never printed, and it does not cross the Local boundary by itself (the user still runs the command that pushes, deploys or touches remote state).

## Commits

After every completed task, commit with the local Git user as author and committer and a `Co-authored-by:` trailer for the agent:

```
git commit -m "..." -m "Co-authored-by: <Agent> <agent-email>"
```

On the user's machine add `-c commit.gpgsign=false`. Cloud sessions keep their preconfigured signing: disabling it makes GitHub show the commits as Unverified.

- Claude → `Co-authored-by: Claude <noreply@anthropic.com>`; Codex → `Co-authored-by: Codex <noreply@openai.com>`.
- On the user's machine the agent is only ever a co-author: never set it as author/committer, and do not pass `--author` or override `user.name`/`user.email`. Cloud sessions already run with the agent's own Git identity preconfigured; leave it as is and still add the trailer.
- Conventional Commits (`feat`, `fix`, `refactor`, `docs`, `style`, `chore`) scoped by package (`feat(frontend)`, `fix(backend)`).
- Atomic: one commit = one coherent, revertible change. Revert formatter edits outside your change. Prefer several small commits.
- Always split hunks: when a file already has uncommitted changes you did not make, stage only your own hunks (`git add -p`, or `git apply --cached` with a filtered patch) and commit just those. Never bundle the user's work-in-progress into your commit; leave it unstaged.
- Adjustments to something just delivered amend or rebase instead of adding noise, but only while the commits are still local. Never amend, rebase, reset or otherwise rewrite a commit that was already pushed (it exists on a remote branch, e.g. `git branch -r --contains <sha>` is non-empty); add a new commit on top instead.
- Validation is hook-driven (Lefthook `lefthook.yml` pre-commit → `scripts/validate-staged.ts` plus formatting and linting of the staged files). Do not run format/lint/type-check as manual pre-commit steps; fix hook failures at the root cause and commit again. Never bypass with `--no-verify` or `LEFTHOOK=0`; fix every failure at its root cause, including pre-existing ones, following the build/type-check rule below.
- Never run type-checkers by hand (`tsc`, `npx tsc`, `bunx tsc`, `bun check`, `turbo run check-types`) to "verify" before committing, nor linters or formatters outside the hook: the pre-commit hook already runs them on exactly what you staged, and every extra run competes for CPU with the hooks of other concurrent sessions, slowing all commits. Commit, let the hook report errors, fix them and commit again. Only run one yourself when the user explicitly asks, or for the pre-PR/pre-merge check below.
- When a build or type-check (the pre-commit hook or the pre-PR/pre-merge check) fails, fix the errors first and commit only those fixes in their own atomic commit (`fix(<package>)`), including errors that were already there before your changes; then rerun the build/type-check and commit your own work.

## Agent changes

Any change related to agents (instructions, skills, hooks or configuration) must support at least **Codex and Claude Code**. Keep shared behavior in agent-neutral sources and wire it into both agents; do not implement it for only one. Apply corresponding shared behavior to the template at `/home/hyoretsu/Projects/ts-monorepo` and keep the global instructions for both agents aligned in the same task. Guideline-file edits are restricted to the template and global instructions, as specified below. In the template, put cross-project directives only in the root `AGENTS.md`, not in package-level guidelines. The template is the source of truth when shared rules diverge; preserve each project's actual domain and stack specifics.

- **Directives live in `AGENTS.md`, never in an agent's private memory**, so every agent and every contributor follows them. When the user gives a correction, preference or way of working, write it in `AGENTS.md`: one that applies to any project goes in the template's root `AGENTS.md` and the global instructions and is propagated; a project-specific one goes in that project's `AGENTS.md`. Move directives found in memory there and delete the memory.

## Template change propagation

- The template is `~/Projects/ts-monorepo`. For every requested template change, read `~/Projects/template-sync.txt` and propagate the completed change to each listed project in the same task, unless the user explicitly limits the scope. The file is a local, newline-separated list of project directory paths; ignore blank lines, expand a leading `~/`, and resolve relative paths against `~/Projects`. Deduplicate resolved paths and skip the template itself. Never execute file contents as shell commands. An empty file means no downstream projects; report a missing file or invalid project path rather than silently claiming propagation succeeded.
- Adapt the change to each project's actual stack and domain; do not blindly copy template files or overwrite branding, configuration, unrelated work or project-specific behavior. Read each project's instructions first. Use an isolated task worktree per repository, validate under its own rules, commit only the propagated change with the local Git identity and agent co-author, and integrate it back into that project's original branch. Do not push or perform remote operations. Report each project's commit or any blocker; do not claim the task fully propagated while a target remains blocked.
- **`AGENTS.md` files are always propagated; `CLAUDE.md` is never kept in projects.** Agent guideline files follow the same propagation as everything else: sync the template's root `AGENTS.md` and nested `AGENTS.md` files and delete any `CLAUDE.md` in the template and in every listed project (only the global `~/.claude/CLAUDE.md` stays) to every listed project, adapting only project-specific domain, stack and branding content, which each project keeps. The shared global instructions at `~/.agents/AGENTS.md` (used by both Codex and Claude Code) stay aligned with the template's cross-project directives, preserving global-only context.
- Propagation covers every change made in the template (code fixes, tooling and dependencies, not only guidelines), without being asked. A template change is not done while propagation is pending.

## Plans

Only large features executed in Plan mode need a plan. `docs/` is product/domain knowledge; `plans/` is execution history organized by lifecycle:

- `plans/`: only newly created or in-progress plans.
- `plans/done/`: code-complete plans. Move the plan here as soon as all planned code is implemented; developer validation and approval are the developers’ responsibility and do not keep a plan open. Record any pending validation or approval explicitly in the archived plan without marking it as completed.
- `plans/discarded/`: abandoned, rejected or superseded plans. Record why they were discarded and link a replacement when applicable; never mark them completed just to archive them.

Name plans `NNNN-kebab-slug.md`, using the next sequential number across all three locations; never reuse an archived plan's number. Preserve the filename when moving a plan, update references and relative links, and commit the move with the corresponding completion or discard update. When resuming, read the existing plan wherever it is; if reopened, move it back to `plans/`. After each completed step, update progress and commit that update with the step's changes.

## Pre-PR / pre-merge

Run type-check and build for affected packages before a PR or merge. Local validation type-checks affected packages, runs the backend and frontend unit tests affected by the staged source and runs the tests of staged `finance`, `observability` and `polp-api` packages; CI runs unit, integration and E2E tests of affected packages, plus the frontend performance budgets and browser scenarios, on pull requests and on every `main` push; the stable release workflow runs no tests, since it only accepts commits whose nightly run passed CI. No local check authorizes push, deploy or remote database operations.

## Structure and naming

**File naming follows responsibilities.** Components, classes, use cases and DTO schemas use PascalCase: `AuthTabs.tsx`, `LoginForm.tsx`, `FormField.tsx`. Utilities, hooks and configs use kebab-case. Preserve established directory structures and their index barrels. Avoid unrelated renames.

**Repeated layouts stay aligned.** Sibling items that repeat one layout (cards in a grid, rows in a list) always share the same structure: when any sibling shows an optional section (due date, sharing tag, badge, notice, footer line), every sibling reserves that section's space, empty when it has no content; when no sibling shows it, the space collapses. Never implement this with per-page height guesses, `min-h-*` or manual flags: use `AlignedGrid`/`AlignedGridItem`/`AlignedSlot` from `frontend/src/components/ui/AlignedGrid.tsx` (CSS subgrid). Every optional section is an `AlignedSlot` rendered unconditionally with a fixed slot count per item.

**Producer scripts are named `export` and write to `out/`.** Any script that generates artifacts consumed by other tasks or projects (contract emission, schemas, OpenAPI, clients) is a workspace `export` script writing into that workspace's `out/`, backed by a cached Turbo `export` task with `outputs: ["out/**"]`; consumers depend on `^export`. Never invent per-tool names such as `contract:emit`, `codegen` or `emit`.

**Never hardcode catalog or domain data.** Network restrictions, asset price references and conversion factors, contract addresses, token allowlists and rules about a specific network, asset or provider stay out of source code. They belong in administrator configuration, user decisions or a fetched source; code implements the general rule.

**Production is the default name.** Whatever belongs to production uses the bare project name, never a `prod` suffix: databases, roles, vhosts, namespaces, cloud resources, Compose projects. Only the other environments are suffixed (`<project>_staging`, `<project>-staging`, `<project>-dev`). File names, SOPS keys and GitHub environments that select an environment keep `prod`. Anything that grants access by name prefix includes the separator (`<project>.`), so production never reaches the suffixed names.

**Reuse before creating.** Before writing a UI primitive, widget or utility, or adding a dependency for it, search the whole codebase for an existing one, including feature folders such as `routes/**/components`. Promote it to the shared location when a second place needs it.

**The project's logo lives at the repository root as `icon.png`.** It is a square PNG, the one uploaded to GitHub Apps and other vendor settings; `scripts/github-apps.ts` reads its edge colour for the badge background.

**Verify name suggestions via web search first.** Whenever suggesting names for a product, SaaS, project, package or company, run a web search on each candidate first and filter out any name already used by an existing product, project or company.

**Dates in the interface use `/`.** Every date shown to the user is formatted as `dd/MM/yyyy` (never raw ISO `yyyy-MM-dd` or `-` separators) through `formatLocalDate` from `@/lib/date`.

## Tests

- Unit tests sit next to the file under test: `Foo.ts` → `Foo.test.ts`.
- Integration/E2E tests (several units, DB, cross-module) live in a `tests/` folder in the module. Never name it `__tests__` or any `__…__` form.
- Backend runs on Bun: `bun:test` and `bun test`.
- Pre-commit runs the backend and frontend unit tests affected by the modified files (`--changed`); the full suite runs in CI.
- Ephemeral test services: the runner uses `DATABASE_DEV_URL` (or `POSTGRES_DEV_URL`), `REDIS_DEV_URL` and `RABBITMQ_DEV_URL` (set globally or in `.env`) when present, and starts a Docker container for each one that is missing. On an existing server it only creates and removes its own resources and never touches existing ones: Postgres gets a random uniquely named database (any database name in the URL is ignored), Redis keys and RabbitMQ queues/exchanges are namespaced per run and deleted afterwards.
- **Choose the lightest test that fails when the rule breaks:** a unit test (`bun -F frontend test:unit` or `bun run test:unit`), then static markup with `renderToStaticMarkup`, then a browser scenario, only for interaction, layout, navigation and focus.
- **Integration tests run only remotely, in CI, never on the user's machine.** This covers every suite that needs disposable services or the in-process/HTTP backend (integration, backend and SQL E2E, coverage runs built on them), including a single file and the check of a fix. Write or update them with the change and commit; locally run only the unit tests of what changed. The push that starts CI stays with the user (Local boundary): report which integration tests have not run yet, and never describe them as passing. Browser specs follow their own section.
- **Every fix for a bug or a newly found case ships with an automated test that reproduces it**, without being asked: check that it fails without the fix and passes with it (an integration test is only checked by CI), and commit it with the fix. Follow the project's test layout.

## Browser automation

Every Playwright run and every script that launches a browser goes through `scripts/browser-budget.ts` (`bun run browser -- <command>`, or `bun ../scripts/browser-budget.ts ...` from `frontend/`): it holds a machine-wide slot, pins the process tree to a couple of CPUs at idle IO priority and nice 19, forces Playwright to one worker and kills leftover Chromium on exit. When the guaranteed slot is busy it may open leeway only while the machine has free memory and idle CPU. Never run `playwright`/`bunx playwright` or launch Chromium directly, even for a quick screenshot or ad-hoc script, and never pass `--workers` or `-j` to raise the count; several agents with unrestricted headless Chromium starve the local LLM gateway and break every session. Without names, `bun -F frontend test:browser` runs the scenarios the changed files reach (a shared component runs every page and component scenario that uses it, and nothing else); CI passes the changed files through `BROWSER_CHANGED_FILES`, locally they come from Git, and `--all` or named specs select explicitly. Capture every state and width of a screenshot check in one browser run. The server of a Playwright config takes its port from `BROWSER_PORT`, never a fixed one. Heavy work without a browser (builds) goes through `scripts/machine-budget.ts`, whose limit follows the free memory and CPU. Playwright is for what needs a real browser (interaction, layout, navigation, screenshots); logic, markup and data checks run in the plain unit test runner, and builds/codegen/listings stay outside the budget. Defaults (override through `BROWSER_BUDGET_SLOTS`, `BROWSER_BUDGET_LEEWAY_SLOTS`, `BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB`, `BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU`, `BROWSER_BUDGET_CPUS`, `BROWSER_BUDGET_WORKERS`, `BROWSER_BUDGET_WAIT_MS`, `HEAVY_BUDGET_*`): one guaranteed slot plus one leeway slot under headroom, 2 CPUs, 1 worker, 30 min queue wait. Keep agent browser runs headless. Details: [browser budget guide](docs/development/browser.md).

## i18n - Mandatory Rule

The translation files in [frontend/src/i18n/locales/](frontend/src/i18n/locales/) **must remain synchronized**. The project is adopting i18n: these paths are the target layout and are created with the first i18n setup. Until then, add no hardcoded locale-specific structure elsewhere.

**Every time you add, rename, or remove a key, apply the change to ALL locale files in the same operation.** Never leave one locale behind another, even if the final translation still needs review - in that case, use the fallback-language string as a placeholder and leave a comment in the PR, but ensure the key structure is identical across files.

- The fallback locale is the ground truth for types (see `frontend/src/i18n/types.d.ts`).
- Keys inside JSON files follow alphabetical order (linter rule).
- When introducing a new namespace, register it in `frontend/src/i18n/config.ts` and in `types.d.ts`.

### Enums Are Frontend-Translatable Contracts

Backend status/error enums (e.g. KYC status, bet status, payout status, error codes) exist to give the frontend predictability: the frontend translates the enum value, it never renders the raw value to the user. Whenever you add or change an enum member on the backend, add the matching translation key to **all** locale files in the same change, and render it through `t()` with the raw value as `defaultValue` (e.g. ``t(`kyc.status.${user.kycStatus}`, { defaultValue: user.kycStatus })``). Never render a raw enum value in the UI.

## Enforced rules

Not repeated elsewhere:

- `bun run lint` (see `eslint.config.mjs`) fails on: `React.` namespace/`import * as React`, `<input type="number|checkbox|date|datetime-local|month|week">`, native `<select>`, `alert`/`confirm`, `t.Intersect`.
- **Every committed env file is also its own `.env.example`; no `.env.example` files exist.** Every variable a package or workflow reads is listed in the matching committed env file — the SOPS-encrypted `dev.enc.env`, `*.enc.env`, `.github/secrets/<environment>.enc.yaml` and Kubernetes `SopsSecret`s, and the plain `.github/vars/<environment>.env` — in alphabetical order, each with a comment explaining it, even when its value is empty (empty means unset). Add every new variable to the relevant file(s) with its comment in the same change that reads it (`*.enc.*` through `sops`); non-sensitive development defaults stay filled there. Sensitive and contributor-shared values (API keys, tokens, SMTP credentials, signing identifiers) live only in SOPS files, never in a gitignored local `.env`, which keeps per-person variables (database, Redis and RabbitMQ URLs, ports, local flags); per-person variables are listed as commented entries in the package's `dev.enc.env` ([secrets guide](docs/development/secrets.md)). Agents may read key names (the dotenv format keeps them in plaintext) but never decrypt or print values.
- **A CI value lives where its producer keeps it**, in one place only ([continuous delivery guide](docs/development/cd.md)). Chosen by a person and not secret: `.github/vars/<environment>.env`. Provided by a person and secret: `.github/secrets/<environment>.enc.yaml`, through `sops`. Created by OpenTofu, or already one of its inputs: a GitHub variable or secret written by `infra/cloud/bootstrap`, never copied into a file. A credential that only one job may see is provided through `infra/cloud/bootstrap.enc.env` and written by OpenTofu to a GitHub environment restricted to that job. Set a GitHub variable or secret by hand only when no file can provide it: the age keys that decrypt SOPS, or a value that pull request CI needs without a SOPS step. Before adding one, check which case applies; when moving one, delete the old copy.
- **Keys in `.env`, committed env files, `.yaml` and `.json` files stay in alphabetical order.** Any script or tool that creates or updates one must keep its keys in alphabetical order, and hand edits follow the same order.
- Edits to generated files (`frontend/src/lib/api/generated/`, `backend/generated/`, `frontend/src-tauri/gen/` except the hand-maintained `gen/android/app/src/main/res/{drawable,values}*`, `packages/sql/out/`, `*.gen.ts`) are blocked before they happen by `scripts/agent-hooks/block-generated-edits.ts`, wired for Claude Code in `.claude/settings.json` and for Codex in `.codex/hooks.json`. Regenerate instead (`backend-endpoint-sdk` skill, frontend build). Keep both configs pointing at the same script.

## Documentation follows implementation

Shared rules describe invariants; repository-specific sections describe the actual stack and exceptions. Keep business rules in `docs/business-rules.md` and engineering rules in `docs/engineering-rules.md`.

## Development guides

First setup of a person or of a project copied from the template (`bun run onboard`): [onboarding guide](docs/development/onboarding.md). Find development guides under `docs/development/` and read those applicable to the change; keep discovery links here when adding new ones. Development stack (`bun run dev:up`, hardened compose services): [dev stack guide](docs/development/dev-stack.md). CD setup and release operations: [continuous delivery guide](docs/development/cd.md). iOS builds on Linux (xtool): [iOS guide](docs/development/ios.md). AI tasks, providers and configuration: [AI assistance guide](docs/development/ai.md). Encrypted secrets (SOPS/age), operator, compose and workflows: [secrets guide](docs/development/secrets.md); agents never decrypt to files, print or commit secrets, and edit `*.enc.*` only through `sops`. Shared browser/Playwright budget (`bun run browser -- ...`): [browser budget guide](docs/development/browser.md).
