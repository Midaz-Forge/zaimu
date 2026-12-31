# Zaimu

A personal finance app: accounts, credit cards and invoices, recurring payments, budgets, loans, shared debts, cashback and crypto, in one place. It has an Elysia API and worker on Bun, and a React app that runs in the browser and as a Tauri desktop and mobile app. The interface is in Brazilian Portuguese, and it works without an account in guest mode.

This page collects the parts that are unusual, why they help and where they stop. The product rules live in [`docs/business-rules.md`](docs/business-rules.md) (Portuguese).

**Jump to:** [Money and privacy](#money-and-privacy) · [Releases](#releases-and-delivery) · [Native apps](#native-apps) · [Backend](#backend-reliability) · [Observability](#observability) · [Frontend](#frontend-behaviour) · [Development](#development-workflow) · [Infrastructure](#infrastructure-and-secrets) · [Quick start](#quick-start) · [Known gaps](#known-gaps)

## Highlights

If you only look at six things:

| What                                                                                            | Why it is worth a look                                                                 |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [Card invoices are read on your device](#card-invoices-are-read-on-your-device)                 | The PDF never leaves the browser, even when it needs OCR.                              |
| [Installed apps download only the changed site files](#updates-that-download-only-what-changed) | Web-only updates skip the installer, and a site that does not start is rolled back.    |
| [Sharing is enforced by the database](#sharing-rules-that-live-in-the-database)                 | A missed check in the API cannot write to someone else's data.                         |
| [Every write proves it refreshes the dashboard](#a-dashboard-cache-that-cannot-be-forgotten)    | A test walks the real routes, so a new endpoint cannot quietly leave stale totals.     |
| [Releases promote tested images](#a-release-is-a-promotion-not-a-rebuild)                       | The container you release is the one CI tested, not a rebuild of it.                   |
| [Test shards that balance themselves](#test-shards-that-balance-themselves)                     | CI splits slow suites using the timings of earlier runs, with no list to keep by hand. |

## Money and privacy

### Card invoices are read on your device

The browser reads the PDF, runs the bank-specific parser and sends only the extracted purchases. Some Mercado Pago files contain a broken character map, so the text comes out shuffled. For those, a local OCR model reads the page to learn the mapping, and the result is accepted only if the purchases add up to the printed total.

- **Why it helps:** the document stays with its owner, several files are parsed at once, and a garbled invoice that does not add up is rejected instead of imported.
- **Limits:** this covers card invoices only. Bank account statements are uploaded and processed by the worker. OCR is used only for Mercado Pago.
- **Source:** [`parse-statement-pdf.ts`](frontend/src/lib/statement-parsing/parse-statement-pdf.ts), [`ocr-statement-text.ts`](frontend/src/lib/statement-parsing/ocr-statement-text.ts), [`mercado-pago-ocr-decoder.ts`](packages/finance/src/statement-parsing/mercado-pago-ocr-decoder.ts)

### One finance engine for the server and guest mode

Invoice cycles, loan schedules, forecasts, yields and cashback live in `packages/finance`. The API and the browser both use it. In guest mode the data stays in IndexedDB and the same code does the maths.

- **Why it helps:** both modes follow the same calculations, and a rule is fixed in one place. The loan prepayment planner can also search scenarios in a Web Worker without blocking the page.
- **Limits:** guests have no sharing, bank sync, AI or cashback rules.
- **Source:** [`packages/finance`](packages/finance/src), [`localStorage.ts`](frontend/src/lib/localStorage.ts), [`loan-planner.worker.ts`](frontend/src/lib/loan-planner.worker.ts)

### Crypto amounts that are never rounded

Asset quantities are stored as `Numeric(38,18)`, travel as decimal strings and are added as `BigInt`. The database layer keeps those columns as text instead of using its usual conversion to numbers.

- **Why it helps:** an 18-decimal balance survives every step from the database to the screen.
- **Limits:** other monetary columns are still converted to JavaScript numbers and rounded to the currency's scale.
- **Source:** [`asset-amount.ts`](packages/finance/src/asset-amount.ts), [`packages/sql/src/index.ts`](packages/sql/src/index.ts)

### Sharing rules that live in the database

You can share everything, a type of data, an institution, a single item or a tag, as view or edit. SQL functions decide what is visible, and a trigger checks each write against the user who made the request.

- **Why it helps:** reads and writes follow the same rules, and a missing check in an endpoint fails with a permission error instead of changing another person's data.
- **Limits:** the trigger acts only when the request's user is set, which the API does for writes. Jobs and scripts that do not set it are not restricted, and administrators are exempt.
- **Source:** [`data-sharing.sql`](packages/sql/scripts/data-sharing.sql), [`account-transfer-guards.sql`](packages/sql/scripts/account-transfer-guards.sql), [`ownership.ts`](backend/src/modules/auth/ownership.ts)

### AI behind a single door

One gateway makes every model call. It checks consent, the daily quota and availability, masks identifiers such as CPF, e-mail and card numbers, validates the answer against a schema and records token counts but never content.

- **Why it helps:** a new AI feature cannot skip consent or logging rules, and suggestions are never saved without approval.
- **Limits:** masking applies to text. **The optional AI statement reader sends the original PDF to the provider.** Masking is pattern-based, so it can miss things. The feature is off unless a provider, key and models are configured and the user opts in.
- **Source:** [`ai-gateway.ts`](backend/src/modules/ai/application/ai-gateway.ts), [`redact.ts`](backend/src/modules/ai/domain/redact.ts), [`statement-extraction.ts`](backend/src/modules/ai/application/statement-extraction.ts), [guide](docs/development/ai.md)

## Releases and delivery

### A release is a promotion, not a rebuild

`stable.yml` takes a version and continues only if a nightly run passed CI for that exact commit and every service has an image for it. It pushes the release commit and tag with `git push --atomic`, then retags the existing images as `stable` and `X.Y.Z`.

- **Why it helps:** you ship what CI verified, without running the tests again. If `main` moved in the meantime, the push fails before anything is published.
- **Limits:** native apps are rebuilt, because their version is embedded. Pushes that touch only documentation skip the nightly pipeline, so such a commit cannot be released directly.
- **Source:** [`stable.yml`](.github/workflows/stable.yml)

### Images that have no name until CI passes

Images build while the tests run and are pushed without a tag. Only when both succeed do they become `nightly` and `sha-<commit>`. Services that did not change get the new commit's tag on their current image.

- **Why it helps:** the pipeline does not wait for one step to start the other, and an untested image cannot be pulled by name. Every published commit has a complete set.
- **Limits:** failed runs leave untagged versions in the registry. Each service needs one initial `nightly` image.
- **Source:** [`nightly.yml`](.github/workflows/nightly.yml), [`tag-images.sh`](.github/scripts/tag-images.sh), [`plan-cd.py`](.github/scripts/plan-cd.py)

### Nightlies that graduate to stable

Nightly versions are `0.0.0-nightly.<run>`, which sorts above earlier nightlies and below every release. A stable release also updates the nightly channel, and both channels take their store build numbers from the same clock.

- **Why it helps:** nobody guesses the next version, and testers are not stranded on an old nightly.
- **Limits:** going back to nightly means reinstalling it. The update also moves the app from the staging API to production, so users sign in again.
- **Source:** [`plan-cd.py`](.github/scripts/plan-cd.py), [`apps.yml`](.github/workflows/apps.yml)

### Staging moves only once its images exist

Argo CD follows a `staging` branch, and CI advances it only after tagging the images. The push is never forced.

- **Why it helps:** GitOps cannot race the image build, and an old re-run cannot move staging backwards.
- **Limits:** production sync is manual.
- **Source:** [`nightly.yml`](.github/workflows/nightly.yml), [`infra/kubernetes/argocd`](infra/kubernetes/argocd)

### One web image for every environment

The page loads `/config.js` before the app, and each deployment provides its own copy with the API and CDN addresses.

- **Why it helps:** staging and production run the same image, which is what makes promotion possible.
- **Limits:** native apps cannot read a server file, so their address is set at build time.
- **Source:** [`runtime-config.ts`](frontend/src/lib/runtime-config.ts), [`index.html`](frontend/index.html), [`sws.toml`](frontend/sws.toml)

### App releases are checked as a set

Before touching GitHub, the release job rejects empty artifacts, duplicates, unsigned Android builds and anything whose version, commit, platform or variant differs from the plan. Files go to a draft that becomes public last.

- **Why it helps:** no partial releases, and no files from mixed commits.
- **Source:** [`prepare-release.py`](.github/scripts/prepare-release.py), [`verify-play.py`](.github/scripts/verify-play.py)

More in the [continuous delivery guide](docs/development/cd.md).

## Native apps

### Updates that download only what changed

If a new build has the same native code as the installed app, the app downloads just the changed site files in the background and uses them at the next launch. The file list is signed, and every file is checked against its hash.

- **Why it helps:** web-only updates need no installer, including on iOS and Google Play installs. A site that has not started after two launches is dropped for the previous one and not tried again.
- **Limits:** any native change needs a full update, and so does moving from nightly to stable. It is active only in signed CI builds.
- **Source:** [`site-update`](frontend/src-tauri/plugins/site-update), [`site-update.py`](.github/scripts/site-update.py)

### Android self-updates that wait for the user to leave

When the native code did change, a plugin downloads the APK and verifies its SHA-256, package name and version code. On Android 12+, once installs are allowed, it installs after about five minutes in the background.

- **Why it helps:** installing an update closes the app, so a simpler updater would kill it while in use.
- **Limits:** the first update and older Android versions still ask. CI adds the install permissions only to the downloadable APKs, so the Google Play build never does this.
- **Source:** [`SilentInstall.kt`](frontend/src-tauri/plugins/android-update/android/src/main/java/app/selfupdate/SilentInstall.kt), [`build-native.py`](.github/scripts/build-native.py)

### Desktop updates before launch, not during work

The desktop app installs a pending full update before showing the interface. While it is running, updates appear in a banner and install only on click. A failed check starts the app normally.

- **Why it helps:** users stay current without surprise restarts.
- **Limits:** on Linux only the AppImage updates itself. The five-second timeout covers the check, not the download.
- **Source:** [`native-updater.ts`](frontend/src/lib/native-updater.ts)

### Signing-key changes are caught before release

Each signed Android build records its certificate fingerprint. Publishing compares the current key with the published stable and nightly builds, and a stable release does so before creating its tag.

- **Why it helps:** Android will not install an update signed with a different key, and otherwise you would hear about it from users.
- **Limits:** the first release has nothing to compare with.
- **Source:** [`android-certificate.py`](.github/scripts/android-certificate.py)

### A native app with hot reload

`bun run tauri:devserver` builds "Zaimu Dev", which loads your running Vite server and installs beside the real app.

- **Why it helps:** you rebuild only for native changes; everything else arrives through hot reload.
- **Limits:** whoever controls that dev server runs code with the app's permissions, so keep it on your own devices.
- **Source:** [`tauri-devserver.ts`](scripts/tauri-devserver.ts), [guide](docs/development/dev-stack.md#native-app-on-the-dev-server)

## Backend reliability

### Events that cannot be lost between commit and publish

Each write request runs in one transaction, and its events are saved in that same transaction. Workers claim events with `FOR UPDATE SKIP LOCKED` and a lease, and mark them published only after the broker confirms.

- **Why it helps:** a crash cannot lose an event or publish one that was rolled back.
- **Limits:** delivery is at least once. Consumers skip events they have completed, but the receipt is saved after the work, so handlers must tolerate a repeat. Published rows are not purged.
- **Source:** [`PostgresOutbox.ts`](backend/src/shared/infra/outbox/PostgresOutbox.ts), [`mutation-transaction.ts`](backend/src/shared/infra/elysia/mutation-transaction.ts), [`process-broker-message.ts`](backend/src/shared/infra/broker/process-broker-message.ts)

### One transaction for every way of querying

Inside a transaction, the query builder and raw SQL use the same physical connection, and nested calls join the outer transaction. A request that ends with an error status rolls everything back, and cache updates wait for the commit.

- **Why it helps:** no query quietly escapes the transaction.
- **Limits:** nested calls get no savepoint of their own. Code that needs a partial rollback creates one by hand.
- **Source:** [`packages/sql/src/index.ts`](packages/sql/src/index.ts), [`mutation-transaction.ts`](backend/src/shared/infra/elysia/mutation-transaction.ts)

### Two environments on one database

Queued work records which environment created it, and only that environment picks it up. Domain events go to a shared exchange, so every environment clears its cache.

- **Why it helps:** development and staging can share data without running each other's jobs or showing stale values.
- **Limits:** work waits while its environment is down.
- **Source:** [`service-namespace.ts`](backend/src/shared/infra/service-namespace.ts), [`PostgresOutbox.ts`](backend/src/shared/infra/outbox/PostgresOutbox.ts)

### Cache invalidation that beats a slow reader

Each cached area has a generation number and a fence. Writes raise the fence before they start, and a Lua script stores a result only if nothing changed since the read began.

- **Why it helps:** a slow query cannot put stale data back. If Redis is down, reads use PostgreSQL, and the whole cache is retired when it returns.
- **Source:** [`DistributedCache.ts`](backend/src/shared/infra/cache/DistributedCache.ts), [`RedisCache.ts`](backend/src/shared/infra/cache/RedisCache.ts)

### A dashboard cache that cannot be forgotten

Dashboard results stay cached until something changes them. A test walks every mutating route on the real server and fails if one neither refreshes the dashboard nor appears in a short list of exceptions, each with a reason.

- **Why it helps:** long caching stays safe as endpoints are added.
- **Limits:** a 24-hour maximum age covers anything the test cannot see, such as a new input that changes without a request.
- **Source:** [contract test](backend/src/shared/infra/elysia/tests/dashboard-invalidation-contract.integration.test.ts), [`data-consistency.ts`](backend/src/shared/infra/elysia/data-consistency.ts)

### Screens that refresh when background work finishes

The worker reports finished jobs over a live stream, and the app refetches only what they touched. A client that already applied its own change ignores the echo; other tabs and devices still update.

- **Why it helps:** imports, bank sync and yield recalculation show up without a reload or constant polling.
- **Limits:** messages sent while a client is disconnected are lost. Imports and bank sync check again on reconnect; other screens catch up on their next load.
- **Source:** [`realtime.ts`](frontend/src/lib/realtime.ts), [`UserEventBus.ts`](backend/src/shared/infra/realtime/UserEventBus.ts)

### Heavy calculations that do not block the API

The dashboard comparison runs in a worker thread that is loaded in advance. Concurrency, waiting time and duration are limited, and a job that finds no ready worker starts a temporary one.

- **Why it helps:** one expensive report does not slow every other request.
- **Limits:** the idle worker uses memory. `COMPARISON_WORKER_STANDBY=false` turns it off.
- **Source:** [`offload.ts`](backend/src/shared/infra/compute/offload.ts), [`standby-worker.ts`](backend/src/shared/infra/compute/standby-worker.ts)

### Webhooks that outlive your own downtime

A small Lambda verifies the bank-sync signature, queues the request in SQS and answers `200` only once it is stored. The worker verifies it again and deletes only what it handled or can never handle. A Cloudflare Worker keeps the public URL stable.

- **Why it helps:** deliveries wait in the queue while the API or database is down.
- **Limits:** optional; the API route works without it. Messages with an unknown source or bad signature are deleted silently, so keep the secrets in sync.
- **Source:** [`webhooks.ts`](backend/src/lambda/webhooks.ts), [`WebhookQueueConsumer.ts`](backend/src/modules/webhooks/infra/WebhookQueueConsumer.ts), [guide](docs/bank-sync.md)

### Retries that stay with the consumer that failed

Every consumer has its own main, retry and dead-letter queues. The broker moves a failed message between them and drops its copy only after the next queue has it.

- **Why it helps:** other subscribers do not see the message twice, and retries survive restarts.
- **Limits:** the delay is a fixed 30 seconds. Add new queues to the declared topology.
- **Source:** [`topology.ts`](backend/src/shared/infra/broker/topology.ts), [`process-broker-message.ts`](backend/src/shared/infra/broker/process-broker-message.ts)

### Types from the API to the browser

The database contract types the queries. TypeBox schemas on each route produce the OpenAPI file, and that generates the frontend's client, types and React Query hooks. Generation is skipped when nothing it depends on changed.

- **Why it helps:** the browser and the API cannot quietly drift apart, and generation needs no running server or database.
- **Limits:** the API schemas are written by hand, not derived from the database. A few endpoints still have handwritten hooks. It relies on a Prisma 8 release candidate.
- **Source:** [`export-openapi.ts`](backend/scripts/export-openapi.ts), [`kubb.config.ts`](frontend/kubb.config.ts), [`sdk-generation-cache.ts`](frontend/scripts/sdk-generation-cache.ts)

### Migrations that refuse to guess

An empty database is built by one baseline migration and its successors. A database with an unknown marker, or with tables but no marker, is refused before anything changes.

- **Why it helps:** pointing the command at the wrong database stops with an error instead of altering it.
- **Source:** [`migrate.ts`](packages/sql/scripts/migrate.ts), [rules](docs/engineering-rules.md#adding-a-migration)

## Observability

Backend export is off until you set `OTEL_EXPORTER_OTLP_ENDPOINT`. See the [observability guide](docs/observability.md).

### Function-level tracing without touching application code

A Bun plugin rewrites backend functions with span wrappers, in development and in release bundles. It skips trivial functions and stops at 32 levels or 1,000 spans per operation. Because `bun --watch` does not see files delivered by a plugin, it also watches the sources and restarts the process itself.

- **Why it helps:** detailed traces with no manual spans to maintain, and hot reload keeps working.
- **Source:** [`transform.ts`](packages/observability/src/transform.ts), [`plugin.ts`](packages/observability/src/plugin.ts)

### Telemetry that is private by default

Only allow-listed technical fields are exported. SQL spans carry the verb, table and row count, never the query text or parameters. Browser and Tauri clients send traces through an API gateway that accepts a restricted subset.

- **Why it helps:** financial data and credentials stay out of the telemetry stack, and the collector is never public.
- **Limits:** while exporting, only errors are still printed locally.
- **Source:** [`sanitize.ts`](packages/observability/src/sanitize.ts), [`gateway.ts`](packages/observability/src/gateway.ts)

### Sampled traces, unsampled latency

In production the collector keeps errors, traces over two seconds and 10% of the rest. Request histograms are built before sampling. An optional `x-trace-url` header links any response to its trace.

- **Why it helps:** you save trace storage and still get latency figures based on every request.
- **Limits:** some links point to traces that were not kept.
- **Source:** [`collector.yaml`](observability/collector.yaml), [`trace-url.ts`](packages/observability/src/trace-url.ts)

### Monitoring that watches itself

An alert covers refused and failed telemetry exports as well as missing targets.

- **Why it helps:** a broken pipeline does not look like a quiet system.
- **Limits:** no contacts are configured, so alerts appear only in Prometheus.
- **Source:** [`alerts.yaml`](observability/alerts.yaml)

## Frontend behaviour

### Quick clicks become one request

Independent list actions, such as approving imported items one by one, are collected for a moment and sent together. Each one keeps its own validation, permissions, transaction and result. The client and server share the same list of allowed routes.

- **Why it helps:** working through a long review does not send dozens of requests or refetch after each click, and one failure does not undo the others.
- **Limits:** forms, uploads and authentication are always sent at once. An uncertain batch is never repeated automatically.
- **Source:** [`batch-policy.ts`](shared/batch-policy.ts), [`ActionBatchQueue.ts`](frontend/src/lib/api/ActionBatchQueue.ts)

### Requests that are never silently repeated

The API client disables automatic retries for writes and has no default timeout. Responses that arrive after you switch accounts are discarded.

- **Why it helps:** an uncertain response does not become a duplicate payment, and one account's data never lands in another's cache.
- **Source:** [`client-api.ts`](frontend/src/lib/api/client-api.ts)

### Back closes the dialog, not the page

Each open dialog adds one history entry. Back closes only the topmost one, and closing a dialog any other way consumes its entry. Dialogs with a URL also work as direct links.

- **Why it helps:** the Android Back button does what people expect, with no phantom steps in the history.
- **Limits:** applies to anything built on the shared `Dialog`.
- **Source:** [`dialog-history.ts`](frontend/src/lib/dialog-history.ts)

### Overlays that handle scrolling and mobile keyboards

Dialogs size themselves from the visible viewport, and scroll gestures stop at the dialog's edge.

- **Why it helps:** submit buttons stay above the keyboard, and the page does not move behind a dialog.
- **Limits:** dialogs are non-modal by default, so Radix's focus trap does not apply.
- **Source:** [`visible-viewport.ts`](frontend/src/lib/visible-viewport.ts), [`use-scroll-boundary.ts`](frontend/src/hooks/use-scroll-boundary.ts)

### Toasts that stay dismissed

If someone dismisses a loading toast, its later result does not bring it back. Repeated errors collapse into one, and at most five toasts are active.

- **Why it helps:** no error floods, and common network errors become readable messages.
- **Source:** [`toast.ts`](frontend/src/lib/toast.ts)

### Performance budgets that count instead of timing

Browser tests count endless animations, blur effects, page elements and React commits per interaction.

- **Why it helps:** a slow CI machine does not cause false failures, and a screen that starts rendering too often is caught.
- **Limits:** they run in guest mode, so they do not measure the API.
- **Source:** [`budgets.spec.ts`](frontend/tests/performance/budgets.spec.ts), [guide](docs/testing.md#performance-do-frontend)

## Development workflow

### A dev stack that assumes the dev server gets compromised

`bun run dev:up` runs services as an unprivileged user with a read-only filesystem and no capabilities. Containers never see `.git`, CI files or infrastructure. Secrets are decrypted on the host and split per service.

- **Why it helps:** a compromised frontend cannot plant a git hook, and is not given the backend's secrets.
- **Limits:** the frontend container can read everything in `packages/`, so delete any plaintext `packages/sql/.env` before using this stack. Development only; production images do not have equivalent hardening. It expects Podman, an external `proxy` network and a label-based Caddy proxy, and its hostnames belong to the author.
- **Source:** [`compose.yaml`](compose.yaml), [`dev-up.ts`](scripts/dev-up.ts), [guide](docs/development/dev-stack.md)

### Dev containers that recover and migrate themselves

Health checks restart a service after repeated failures, probing only what that service uses. A watcher applies migrations once the files have stopped changing.

- **Why it helps:** half-saved migrations are not applied, and unhealthy services do not sit there until someone notices.
- **Source:** [`dev-healthcheck.sh`](scripts/dev-healthcheck.sh), [`dev-migration-watch.sh`](scripts/dev-migration-watch.sh)

### Patch updates with a cooldown

`dev:up` applies patch updates that are at least seven days old, carries the files in [`patches/`](patches) over to the new versions, runs the normal hooks and reverts if anything fails.

- **Why it helps:** dependencies stay fresh, with time for a hijacked release to be noticed.
- **Limits:** it **commits to your current branch**. Pass `--no-update` to skip it. Prereleases, such as Prisma, are updated by hand.
- **Source:** [`dev-patch-update.ts`](scripts/dev-patch-update.ts)

### Tests that refuse to touch real data

The runner starts disposable PostgreSQL, Valkey and RabbitMQ containers on random local ports, or creates temporary resources on servers named in `*_DEV_URL` variables. Migrations run once, and each suite gets its own copy of the result. Outside requests are blocked.

- **Why it helps:** an inherited `DATABASE_URL` cannot point the tests at a real database, and an unclassified test file fails the run instead of being skipped.
- **Source:** [`test-runner.ts`](scripts/test-runner.ts), [`network.ts`](scripts/testing/network.ts), [guide](docs/testing.md)

### Test shards that balance themselves

CI measures every test file. Each nightly publishes the timings, and the next run uses them to decide how many jobs to start and which files go together.

- **Why it helps:** jobs finish at about the same time without a hand-kept list, and files too slow to balance get a warning.
- **Limits:** a file cannot be split between jobs.
- **Source:** [`shards.ts`](scripts/testing/shards.ts), [`ci-plan.ts`](scripts/ci-plan.ts), [`test-durations.ts`](scripts/test-durations.ts)

### Commit checks that follow dependencies

The pre-commit hook type-checks the staged packages and the ones that depend on them, and runs the affected backend unit tests. It rejects plaintext environment files and checks that staged `*.enc.*` files really are encrypted.

- **Why it helps:** breakage shows up before the commit, and a misleading file name cannot leak a secret.
- **Limits:** the dependency list is written by hand, so new packages must be added to it.
- **Source:** [`validate-staged.ts`](scripts/validate-staged.ts), [`lint-staged.config.mjs`](lint-staged.config.mjs)

### One rule set for every coding agent

`AGENTS.md` files hold the instructions, `.agents/skills` holds the procedures, and one hook guards both Claude Code and Codex. It blocks edits to generated and encrypted files and names the command to use instead. A setup script prepares [separate worktrees](.agents/skills/task-worktree/SKILL.md) for parallel work.

- **Why it helps:** agents follow the same workflow, and fixes do not disappear at the next code generation.
- **Limits:** the hook sees edit tools, not shell commands.
- **Source:** [`AGENTS.md`](AGENTS.md), [`block-generated-edits.ts`](scripts/agent-hooks/block-generated-edits.ts), [`setup-worktree.ts`](scripts/setup-worktree.ts)

## Infrastructure and secrets

### A bootstrap that several repositories can share

One OpenTofu module creates what CI needs: the AWS role, state bucket, Cloudflare tokens and GitHub settings. Later repositories run `adopt` to import the account-wide objects the first one created. Its state is encrypted, so it is committed.

- **Why it helps:** a second repository does not fail on "already exists", and CI's role cannot change its own permissions.
- **Limits:** needs administrator credentials and changes real cloud and GitHub resources.
- **Source:** [`infra/cloud/bootstrap`](infra/cloud/bootstrap), [`bootstrap.ts`](scripts/bootstrap.ts), [guide](docs/development/cd.md#infrastructure-opentofu)

### AWS access without stored CI keys

CI assumes its role through GitHub's OIDC provider, and the role trusts only the exact GitHub environments that need it.

- **Why it helps:** there is no long-lived AWS key in CI to leak.
- **Limits:** the plan environment uses the same role as apply, so protect the workflows accordingly.
- **Source:** [`aws.tf`](infra/cloud/bootstrap/aws.tf), [`infra.yml`](.github/workflows/infra.yml)

### Secrets reviewed like code

Encrypted secrets live beside the code, with separate staging and production keys. `sops:add` grants access and re-encrypts the matching files. `sops:keys` refuses to generate a key when GitHub already has one that is missing locally.

- **Why it helps:** secret changes appear in review, and a new laptop cannot silently rotate the key CI depends on.
- **Source:** [`sops-add.ts`](scripts/sops-add.ts), [`sops-keys.ts`](scripts/sops-keys.ts), [guide](docs/development/secrets.md)

## Quick start

You need [Bun](https://bun.sh) 1.4.5, plus PostgreSQL, Redis and RabbitMQ. The migrations need an empty PostgreSQL database.

```sh
git clone git@github.com:Midaz-Forge/zaimu.git
cd zaimu
bun install

# Each package's dev.enc.env carries the shared development defaults; .env holds your personal addresses.
cat > backend/.env <<'EOF'
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/zaimu
REDIS_URL=redis://localhost:6379
RABBITMQ_URL=amqp://guest:guest@localhost:5672
EOF
cp backend/.env packages/sql/.env
echo "BETTER_AUTH_SECRETS=1:$(openssl rand -hex 32)" >> backend/.env
```

Set `DATABASE_URL` to the same database in `backend/.env` and `packages/sql/.env`, and check `REDIS_URL` and `RABBITMQ_URL` in `backend/.env`. Then:

```sh
bun -F sql export
bun -F sql migrate:deploy
bun run dev
```

The API runs on port 3333 and the web app on port 5173. Without a key for the shared secrets, a warning says `dev.enc.env` was skipped. The app still starts, but e-mail (including sign-up codes), bank sync, push notifications and AI need their own credentials. Guest mode needs none of them. The worker fetches public exchange and reference rates when it starts.

If you later switch to `bun run dev:up`, move these values to encrypted `local.enc.env` files as the [secrets guide](docs/development/secrets.md#local-development-and-bootstrap) explains, and delete the plaintext `.env` files. Its frontend container can read `packages/sql/.env`.

`bun run test` runs the unit tests of every package locally; integration and E2E suites run only in CI. `bun run test:browser` runs the browser scenarios the changed files reach (name specs or pass `--all` for the whole suite). The [testing guide](docs/testing.md) lists the images and the browser they need.

## Known gaps

- **The Compose production worker does not process jobs:** in [`compose.production.yaml`](compose.production.yaml) the `worker` service uses the backend image without its own command, so it starts a second API. The Kubernetes manifests set the command correctly.
- **The Compose production web container gets every secret:** it receives the same `.env` as the backend, although it only serves static files.
- **The circuit breaker is not used yet:** [`DistributedCircuitBreaker.ts`](backend/src/shared/infra/DistributedCircuitBreaker.ts) is available, but no external call goes through it.
- **Some CI actions are not pinned:** `hyoretsu/gh-actions` is used at `@main`.
- **Unsigned installers:** Windows and macOS builds are not signed or notarized. Without Apple signing settings, iOS builds are for the simulator only.

## Repository map

| Path                              | Contents                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------- |
| [`backend/`](backend)             | API, worker, webhook Lambda and performance tools                                                 |
| [`frontend/`](frontend)           | React app, Tauri shell and OCR models                                                             |
| [`packages/`](packages)           | Finance rules, database, observability and the bank-sync API client                               |
| [`shared/`](shared)               | The action list that the API and the browser must agree on                                        |
| [`patches/`](patches)             | Better Auth without its unused Prisma and Kysely dependencies                                     |
| [`infra/`](infra)                 | OpenTofu, Kubernetes and production Compose configuration                                         |
| [`observability/`](observability) | Collector, dashboards and alerts                                                                  |
| [`scripts/`](scripts)             | Development, secrets, test and iOS commands                                                       |
| [`docs/`](docs)                   | [Business](docs/business-rules.md) and [engineering](docs/engineering-rules.md) rules, and guides |
| [`plans/`](plans)                 | Current and finished implementation plans                                                         |
