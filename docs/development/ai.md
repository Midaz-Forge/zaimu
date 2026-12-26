# AI assistance

Rules: [business rules](../business-rules.md#assistência-por-ia), [engineering rules](../engineering-rules.md#ai-assistance), plan `plans/0051-ai-assistance.md`.

## Layout

`backend/src/modules/ai/`: `domain/` (`llm-provider.ts` port, `ai-tasks.ts`, `redact.ts`), `application/` (`ai-gateway.ts`, `ai-usage.ts`, `ai-settings.ts`, `ai-cache.ts` and one file per task), `infra/` (`openai/OpenAiProvider.ts`, `FakeProvider.ts`, `provider-registry.ts`, `AiController.ts`), `tests/`.

## Configuration (`backend/.env.example`)

| Variable                 | Purpose                                                       |
| ------------------------ | ------------------------------------------------------------- |
| `AI_PROVIDER`            | Adapter name (`openai`).                                      |
| `OPENAI_API_KEY`         | Provider credential. Without it the feature is unavailable.   |
| `AI_MODEL_FAST`          | Model for classification, normalization and short extraction. |
| `AI_MODEL_SMART`         | Model for PDFs and the assistant.                             |
| `AI_DAILY_REQUEST_LIMIT` | Per-user daily quota (default 200).                           |
| `AI_REQUEST_TIMEOUT_MS`  | Provider call timeout (default 60000).                        |

Without key and models, `GET /ai/settings` returns `available: false` and the UI explains it.

## Adding a task

1. Add the value to `ai-tasks.ts` and pick a tier (`fast` or `smart`).
2. Create `application/<task>.ts` with the system prompt, the TypeBox output schema and a deterministic validation of the result (money in cents/`Decimal`, never trusted from the model). Call only `AiGateway`, never a provider.
3. Expose it from a route file mounted by `AiController` (requires `enabled`); regenerate the SDK (`backend-endpoint-sdk`).
4. Translate new error enums in the frontend and mark results with `AiSuggestionBadge`; items must stay out of batch approval.
5. Test with `FakeProvider` in `ai/tests/` (consent, quota, redaction, invalid output, user isolation, no content in `AiUsage`, no financial writes).

## Adding a provider

Implement `LlmProvider` (`generateObject`, `runTools`) in `ai/infra/<name>/`, map its token usage to `LlmUsage`, register it in `provider-registry.ts` keyed by `AI_PROVIDER`, report unavailable when its credentials or models are missing, and document its variables above. Nothing outside the adapter and registry may change.

## Splitting slow test files

`.github/workflows/split-slow-tests.yml` runs after each main push's nightly. When a test file is over the limit in two different
measurements (`SLOW_FILE_SECONDS`), Claude Code splits it by subject and a pull request is opened. Nothing is merged on its own.

1. `find` picks the slowest confirmed file. It skips files whose split is open or was closed without merging, and stops for 7 days after a failed attempt.
2. `split` runs Claude Code through OmniRoute with file tools only, no shell. `scripts/testing/split-check.ts` then requires every test to
   have exactly the same code as before and nothing but test files and the manifest to change; types and the tests must pass. Problems go
   back to the model once.
3. `pull-request` checks the patch again on a clean checkout, without executing it, and opens the pull request with the `<repo>-split-tests` app.

The gateway key and the app's key live in separate environments (`split-tests-agent`, `split-tests-pr`), usable only from `main`.

Setup, by a person:

1. Create an OmniRoute key only for this, limited if possible, and add it with `sops infra/cloud/bootstrap.enc.env` as `TF_VAR_omniroute_api_key`,
   next to `TF_VAR_omniroute_url` (HTTPS address, without `/v1`).
2. `bun run infra:bootstrap apps`, then `bun run infra:bootstrap apply` ([GitHub Apps](cd.md#github-apps)).

Until all of it exists, `SPLIT_TESTS_ENABLED` is `false` and the workflow skips itself. Model and effort are the OpenTofu variables
`split_tests_model` (`claude-opus-5-6`) and `split_tests_effort` (`low`), published as the Actions variables `SPLIT_TESTS_MODEL` and
`SPLIT_TESTS_EFFORT`. To split a file now: `gh workflow run split-slow-tests.yml -f file=<path>`.
