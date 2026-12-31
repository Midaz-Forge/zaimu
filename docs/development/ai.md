# AI assistance

Rules: [business rules](../business-rules.md#assistência-por-ia), [engineering rules](../engineering-rules.md#ai-assistance), plan `plans/0051-ai-assistance.md`.

## Layout

`backend/src/modules/ai/`: `domain/` (`llm-provider.ts` port, `ai-tasks.ts`, `redact.ts`), `application/` (`ai-gateway.ts`, `ai-usage.ts`, `ai-settings.ts`, `ai-cache.ts` and one file per task), `infra/` (`openai/OpenAiProvider.ts`, `FakeProvider.ts`, `provider-registry.ts`, `AiController.ts`), `tests/`.

## Configuration (`backend/.env.example`)

| Variable                 | Purpose                                                       |
| ------------------------ | ------------------------------------------------------------- |
| `AI_PROVIDER`            | Adapter name (`openai`).                                      |
| `OPENAI_API_KEY`         | Provider credential. Without it the feature is unavailable.   |
| `OPENAI_BASE_URL`        | OpenAI-compatible gateway, `/v1` included (default OpenAI).   |
| `AI_MODEL_FAST`          | Model for classification, normalization and short extraction. |
| `AI_MODEL_SMART`         | Model for PDFs and the assistant.                             |
| `AI_DAILY_REQUEST_LIMIT` | Per-user daily quota (default 200).                           |
| `AI_REQUEST_TIMEOUT_MS`  | Provider call timeout (default 60000).                        |

Without key and models, `GET /ai/settings` returns `available: false` and the UI explains it.

### OpenAI-compatible gateway (OmniRoute)

The `openai` adapter calls `<OPENAI_BASE_URL>/responses` (Responses API with a strict JSON schema), so the gateway must serve that
endpoint and the chosen models must support structured output. Set `OPENAI_BASE_URL`, `OPENAI_API_KEY` (a key of the gateway, limited
to this use) and the two models, named as the gateway names them, in `backend/dev.enc.env` through `sops`; restart with `bun run dev:up`.
Inside the development containers the address is the gateway's on the shared `proxy` network, or its public HTTPS host.

## Adding a task

1. Add the value to `ai-tasks.ts` and pick a tier (`fast` or `smart`).
2. Create `application/<task>.ts` with the system prompt, the TypeBox output schema and a deterministic validation of the result (money in cents/`Decimal`, never trusted from the model). Call only `AiGateway`, never a provider.
3. Expose it from a route file mounted by `AiController` (requires `enabled`); regenerate the SDK (`backend-endpoint-sdk`).
4. Translate new error enums in the frontend and mark results with `AiSuggestionBadge`; items must stay out of batch approval.
5. Test with `FakeProvider` in `ai/tests/` (consent, quota, redaction, invalid output, user isolation, no content in `AiUsage`, no financial writes).

## Adding a provider

Implement `LlmProvider` (`generateObject`, `runTools`) in `ai/infra/<name>/`, map its token usage to `LlmUsage`, register it in `provider-registry.ts` keyed by `AI_PROVIDER`, report unavailable when its credentials or models are missing, and document its variables above. Nothing outside the adapter and registry may change.

## Agents in workflows

Every workflow that runs an agent takes its model and effort from `AI_MODEL` and `AI_EFFORT` in `.github/vars/staging.env`, never from
variables of its own. `askClaude` (`scripts/testing/agent-patch.ts`) reads them.

## Splitting slow test files

`.github/workflows/split-slow-tests.yml` is dispatched by `ci.yml` when a main push measures a test file over the limit
(`SLOW_FILE_SECONDS`). When a file is over the limit in two different measurements, Claude Code splits it by subject and a pull
request is opened. Nothing is merged on its own.

1. `find` picks the slowest confirmed file. It skips files whose split is open or was closed without merging, and stops for 7 days after a failed attempt.
2. `split` runs Claude Code through OmniRoute with file tools only, no shell. `scripts/testing/split-check.ts` then requires every test to
   have exactly the same code as before and nothing but test files and the manifest to change; types and the tests must pass. Problems go
   back to the model once.
3. `pull-request` checks the patch again on a clean checkout, without executing it, and opens the pull request with the `<repo>-workflows` app.

The gateway key and the app's key live in separate environments (`ai-workflows`, `workflows-app`), usable only from `main`.

Setup, by a person:

1. Create an OmniRoute key only for this, limited if possible, and add it with `sops infra/cloud/bootstrap.enc.env` as `TF_VAR_omniroute_api_key`,
   next to `TF_VAR_omniroute_url` (HTTPS address, without `/v1`).
2. `bun run infra:bootstrap apply` (creates any missing [GitHub Apps](cd.md#github-apps) first, then applies).

`apply` creates the `ai-workflows` environment only when all of it exists, and the workflow skips itself without that environment.

To split a file now: `gh workflow run split-slow-tests.yml -f file=<path>`.

## Fixing failed CI runs

`.github/workflows/fix-ci.yml` runs when the `ci.yml` run of a main push does not pass, and reads its `ci-failures` report
([CI gate](cd.md#ci-gate-and-images)). Nothing is merged on its own. Pull requests get the report only: their code never runs near the credentials.

1. `find` decides what to do. If every job failed before its check ran (setup, network, runner), the failed jobs run again once, unless
   `main` has moved. Otherwise it looks for a fix. A fix that is still open is continued: the work starts from its branch with `main` merged in, and the new commits go to
   the same pull request with a comment. It is left alone if it conflicts with `main` or changes anything outside application code.
2. `fix` repeats the failed checks on that code. If they pass, the failure was flaky or is already fixed, and it stops there. If not, Claude Code
   gets the report and the output, with file tools only, no shell. `scripts/testing/fix-check.ts` limits it to application code and tests: no
   dependencies, configuration, migrations, workflows or performance budgets, and no skipped or removed tests, removed assertions or silenced checks. The failed checks
   and the types must then pass; problems go back to the model up to twice. The model also plans the pull request title and the atomic commits, grouped by package
   with Conventional Commit messages; `scripts/testing/fix-commits.ts` checks that every changed path is in exactly one scoped commit.
3. `pull-request` checks the patch and the commit plan again on a clean checkout, without executing the patch, commits the planned changes atomically and opens the
   pull request with the planned title, whose own CI runs everything.

When a later push to `main` passes CI and the run actually ran and passed every job that failed for an open fix, `ci.yml` closes that pull request with a comment: the failure it repaired is gone. A check the push did not affect, and so was skipped, never closes it.

It uses the same credentials and setup as the [test splitting](#splitting-slow-test-files) and only opens fixes when the `ai-workflows` environment exists; the report and the
second run of failed jobs need no setup.

To fix a run now: `gh workflow run fix-ci.yml -f run=<run id>`.

## Release notes

The `notes` job in `.github/workflows/apps-publish.yml` runs `.github/scripts/release-notes.py` after the native app builds finish (only when a
release will actually be published) and the `ai-workflows` environment exists. It collects commits since the previous `r<rev>` tag (for
nightly) or the previous `vX.Y.Z` tag (for stable) — using compact one-line chunks and a consolidation pass for large ranges — calls OmniRoute (`/v1/messages`) with `AI_MODEL` from `.github/vars/staging.env`,
and uploads `release-notes/notes.md`. The `release` job uses it for the GitHub release body (appended to the nightly header, or as the
stable release body) and falls back to the default notes if the environment is not configured or the gateway fails.
