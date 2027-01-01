# Continuous delivery

## Release channels

Everything merged to `main` is **nightly**; only a version tag (`vX.Y.Z`) becomes **stable**.

Two vocabularies, never mixed: the **channel** (`nightly`, `stable`) names a build and tags its images, releases and updater
manifests; the **environment** (`staging`, `prod`) names where it runs and names the SOPS files, the age keys
(`SOPS_AGE_KEY_STAGING`, `SOPS_AGE_KEY_PRODUCTION`), the OpenTofu environments and the GitHub environments. Nightly runs
against staging and stable against prod. Names fixed by third parties stay as they are: the Google Play `beta` and
`production` tracks.
Delivery is split by trigger, so each run only contains what applies to it:

| Workflow           | Trigger                                                  | Does                                                                                                             |
| ------------------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `ci.yml`           | pull request, push to `main`                             | checks (type-check, build, tests of the affected packages), test timings, and failure reporting                  |
| `nightly.yml`      | push to `main` (parallel with `ci.yml`)                  | image and app builds alongside `ci.yml`, then tags, staging promotion and apps once `ci.yml` passes              |
| `stable.yml`       | manual dispatch with `version` (`X.Y.Z`) on `main`       | verifies the commit's CI verdict and images, commits and tags the release, promotes the images, then stable apps |
| `images.yml`       | called by `nightly.yml`, with the plan of `plan-images`  | image builds, pushed by digest without a tag                                                                     |
| `apps-plan.yml`    | called by `nightly.yml` and `stable.yml`                 | plans the platforms and the version; `sha` selects the commit to build (default: the caller's)                   |
| `apps.yml`         | called by `nightly.yml` and `stable.yml`, with that plan | native builds, kept as artifacts of the run                                                                      |
| `apps-publish.yml` | called by `nightly.yml` and `stable.yml`, with that plan | GitHub release, updater mirror, Google Play, from the artifacts of the same run                                  |

`ci.yml` runs the `.github/actions/detect` composite action (what is affected) and calls `checks.yml` (the checks), whose
`Passed` job is the verdict of the whole set. `nightly.yml` runs alongside `ci.yml` on `main` pushes: it runs `detect`
against the last successful nightly run, builds images in parallel, and waits for `ci.yml` (stopping image builds as soon
as any CI job fails). Manual dispatches of `nightly.yml` call `checks.yml` directly. Single-caller job families live inline in `checks.yml` (build, type-check, tests, performance,
browser, native tests) to keep the Actions sidebar uncluttered. `images.yml` is the exception: GitHub only groups the jobs of a called
workflow in the run graph, so the image builds have their own file.

Independent steps inside a job run concurrently: `parallel` for a self-contained group, `background` with `wait`/`wait-all` when a
chain has to overlap others. Outputs and environment changes of a background step (the SOPS secrets included) exist only after the
wait, and composite actions cannot use these keywords internally, though a whole one can run in the background. Never run two local
composite actions that use the same third-party action at the same time: each downloads it when it starts, and the downloads collide.

`nightly.yml` publishes only if `ci.yml` passes, unless a [hotfix skips the wait](#hotfixes-without-waiting-for-the-tests):

| Channel | Trigger                                                              | Images                                                                        | Apps                                                       | Google Play        |
| ------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------ |
| nightly | push to `main`, after CI                                             | `nightly` and `sha-<commit>`                                                  | per-build `r<rev>` prerelease, version `0.0.0-<rev>`       | `beta` track       |
| stable  | manual dispatch on a `main` commit that went through its nightly run | the commit's `sha-<commit>` images retagged `stable` and `X.Y.Z` (no rebuild) | immutable `vX.Y.Z` release, rebuilt with the final version | `production` track |

There is no `latest` tag. Library packages never become container targets. No workflow
deploys containers to a server or runs database migrations: deploys are manual for now
(Argo CD on Kubernetes: see [Kubernetes and Argo CD](#kubernetes-and-argo-cd)) and production migrations run on the server through the `migrate` service
in `compose.production.yaml` (see [Migrations on deploy](#migrations-on-deploy)).

Releasing: wait for the `ci.yml` and `nightly.yml` runs of the commit to release, then run
`gh workflow run stable.yml -f version=X.Y.Z` on `main`. The run first refuses a `main` commit whose
`CI / Passed` job did not succeed in a `ci.yml` run, one without a complete `sha-<commit>` image set, or a version whose tag already exists, without waiting
for anything. The tests do not run again, since that CI run already passed them. Then
`.github/scripts/set-version.py` sets the version in the root and frontend `package.json`, `tauri.conf.json`,
the Tauri and push plugin `Cargo.toml` files and their `Cargo.lock` entries, and the release commit and `vX.Y.Z` tag are pushed to `main`
atomically (fast-forward only: a `main` that moved since the dispatch aborts before anything is published). The
images of the verified commit are retagged and the apps are built from the release commit. Re-run failed jobs
to retry; a version is never overwritten. The number is chosen only here: the files hold the **last released** version and
nightlies ignore it.

### API URL per environment

The web image does not inline the API URL: the frontend reads `window.__APP_CONFIG__` from `/config.js`
(`frontend/src/lib/runtime-config.ts`), a plain file of constants (`apiUrl`, optional `cdnUrl`) that every deployment
provides, and falls back to the build-time `VITE_API_URL` / `VITE_CDN_URL`. The image ships an empty
`frontend/public/config.js`; without a value in production the app throws `apiUrl is not configured` instead of calling
`localhost`. `frontend/sws.toml` serves `/config.js` with `Cache-Control: no-cache` (scripts are otherwise cached for a
year), so a changed file takes effect on the next page load.

- **Kubernetes:** each overlay has a `config.js` turned into the `zaimu-frontend-config` ConfigMap by Kustomize
  (the name carries a content hash, so editing it rolls the frontend pods) and mounted at `/public/config.js`.
- **Compose:** `compose.production.yaml` bind-mounts `infra/compose/frontend-config.js`.

The same image therefore serves nightly (staging backend) and stable (production backend) and stable still only retags.
Native apps cannot read a server file: `apps.yml` keeps inlining `VITE_API_URL`/`VITE_CDN_URL` and needs a build per
environment. A new key goes in `AppConfig` (`runtime-config.ts`) and in each environment's `config.js`.

## Migrations on deploy

`compose.production.yaml` defines a one-shot `migrate` service that uses the
backend image and runs `bun run migrate:deploy` from `packages/sql`. The `backend`
and `worker` services depend on it with `service_completed_successfully`, so they
start only after migrations succeed; a failed migration aborts `docker compose up`
and keeps the previous containers running. The command is whatever the SQL
package's `migrate:deploy` script does, so the compose file does not depend on a
specific migration tool. `IMAGE_TAG` selects the channel (`stable` by default, `nightly` for
main builds); `BACKEND_IMAGE` and `FRONTEND_IMAGE` override the images, so pin them by digest
for real deploys. Deploy with
`bun run deploy:compose --env prod`, which decrypts `infra/secrets/prod.enc.yaml` to a temporary override and runs
`docker compose -f compose.production.yaml pull && docker compose -f compose.production.yaml up -d`
([Secrets](secrets.md#compose-production-host)).

Migrations run before the new backend starts, so the previous version briefly serves
traffic against the new schema: keep migrations backward compatible (expand, then
contract in a later release).

## Hotfixes without waiting for the tests

Nightly publication can skip the wait for CI, in either way:

- **Push to `main`** with `[skip tests]` in the commit subject (the first line; the body does not count):
  `git commit -m "fix(backend): stop the crash [skip tests]"`. `ci.yml` still runs, and its result arrives after the publication.
  `[skip ci]` is different: GitHub then runs nothing, so nothing is published.
- **Commit already on `main`**: `gh workflow run nightly.yml --ref main -f target=all -f skip-tests=true`.

For stable, once the images of the commit exist: `gh workflow run stable.yml --ref main -f version=X.Y.Z -f skip-tests=true`.

Skipping is not ignoring: `.github/scripts/skip-tests.sh` accepts tests still running or cancelled, but refuses a commit with a
check that already failed. Image and app builds are always awaited. Publications are serialized, so a hotfix queues behind a
nightly run still waiting for its own CI: cancel that run (`gh run cancel <id>`) to go first. Nothing is lost, because the next run
compares with the last successful one.

## CI gate and images

Every main push runs CI on the affected packages: type-check, build, unit, integration and E2E tests, browser scenarios and
performance budgets. The stable workflow runs no tests, it requires that verdict. Backend and frontend are not built a second time by CI there, because their image builds compile them.
`.github/actions/detect` computes the affected packages once, against the last successful nightly run, and both CI and the image plan use
that result. It installs no dependencies: `scripts/affected-packages.ts` fetches Turbo alone, at the version locked in `bun.lock`.
Jobs that run Turbo outside the `hyoretsu/gh-actions` build and check-types actions restore and save the local `.turbo` cache
(`.github/actions/turbo-cache`), under the same key family those actions use, so `generate`, `export` and dependent tasks are shared
across jobs instead of repeated in each one.

The images build while CI runs and are pushed by digest, without a tag. Only when CI passed and every image was built does the
`tag-images` job name them all (`.github/scripts/tag-images.sh`); any failure publishes nothing and leaves only untagged versions
in the registry. When CI fails, `cancel-images` stops the image builds still running, while every check finishes, so one run shows all
the failures. Do not prune untagged versions blindly: the per-platform manifests of tagged images are untagged too.

The native apps also build while CI runs: `apps-plan` and `apps` need only `detect`, and `apps-publish` waits for both CI and the
builds, so nothing is released from a commit that failed. When a CI job fails, `cancel-apps` stops every platform still building,
each through its own concurrency group.

When a check fails in `ci.yml`, `.github/actions/report-failures` writes a report to the run summary and to the
`ci-failures` artifact: each failed job, the relevant part of its log and the command that repeats it. On `main`, `fix-ci.yml` then
opens a pull request with a fix ([guide](ai.md#fixing-failed-ci-runs)). Image build failures in `nightly.yml` write their own failure report without dispatching `fix-ci.yml`.

Slow suites are split into shards by `scripts/ci-plan.ts`, see [the testing guide](../testing.md).

Backend changes select API and worker; frontend changes select the web image. Turbo detects
transitive dependents. Manual dispatch (main only; published only if CI passes) selects `all`, `backend`, `worker` or
`frontend`. Builds run in parallel (maximum six), with separate layer caches per service/variant.
Images are built for `linux/amd64` and `linux/arm64` in one job, with arm64 emulated by QEMU (slower; there is no native runner). Built images receive `nightly` and the full `sha-<commit>` tag. Services CI found unaffected are not
rebuilt: the current `nightly` image is also tagged `sha-<commit>`, so every commit that passed main
has a complete image set and a tag can promote it.

Workflow concurrency serializes publications per ref, without canceling a
partially published run (that would leave `nightly` and the registry cache half
updated). GitHub keeps at most one running and one pending run per concurrency
group; intermediate pending runs are replaced, so CI diffs against the last successful
push run instead of the previous push and no replaced commit's changes
are lost. Pushes touching only docs, plans, observability or agent files skip the
workflow (`paths-ignore`). Pin deployed images by digest (printed in the job
summary), not by tag.

## App builds and releases

Set `VITE_API_URL` in `.github/vars/staging.env` (nightly apps) and `.github/vars/prod.env` (stable apps) to the HTTPS URL of
the matching API; the two environments usually differ. It reaches the native builds and Turbo's frontend build cache key.
Set `DATABASE_URL` for the existing SQL/codegen build pipeline. The CI integration suites read the repository secrets
`DATABASE_TEST_URL`, `REDIS_TEST_URL` and `RABBITMQ_TEST_URL` (mapped to `DATABASE_DEV_URL`, `REDIS_DEV_URL` and `RABBITMQ_DEV_URL`
in `checks.yml`), which `bun run services:provision` writes for the dedicated `zaimu_test` credentials
([guide](secrets.md#service-credentials)); unset, the runner starts local containers instead. Dependency install
uses the root `packageManager` Bun version and `--frozen-lockfile --ignore-scripts`;
the explicit build generates contracts. Docker stages use that same Bun version.
Rust compiler is pinned in `apps.yml`; update deliberately with Cargo.lock.

### Per-environment variables

Non-secret settings live in plain committed dotenv files, one per environment (`staging` for the nightly channel, `prod` for
stable): `.github/vars/staging.env` and `.github/vars/prod.env`. They are reviewable and can differ between channels
(for example `VITE_API_URL`). Format: `KEY=value`, `#` comments, optional quotes, and an empty value means unset.
`.github/actions/sops-env` runs `.github/scripts/load-vars.py` first (a missing file is skipped) and then decrypts the SOPS
file, so a secret wins over a setting of the same name. A job that reads one of these keys needs a checkout and the
`sops-env` step before its first use, and no `if:` may depend on them (conditions are evaluated before any step runs). The files
are their own example: every variable stays listed in alphabetical order with a comment explaining it, even when its value is empty
([the secrets guide](secrets.md)).

| Key                                          | Used by                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `VITE_API_URL`                               | web/native builds, `validate-build-urls.py`                                                 |
| `VITE_APP_URL`                               | native builds (links in emails), `validate-build-urls.py`                                   |
| `TAURI_UPDATER_PUBKEY`                       | desktop updater (unset disables in-app updates)                                             |
| `S3_PREFIX`                                  | updater mirror (`publish-updater-cdn.py`), optional folder                                  |
| `APPLE_DEVELOPMENT_TEAM`                     | iOS signing                                                                                 |
| `NIGHTLY_APP_PLATFORMS` (`staging.env` only) | platforms of a nightly app build; unset means `windows,linux,android`                       |
| `GRAFANA_URL`, `GRAFANA_FOLDER_UID`          | `grafana-dashboards.yml` (staging file)                                                     |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                | `ci-telemetry.yml` (staging file; optional headers in SOPS as `OTEL_EXPORTER_OTLP_HEADERS`) |
| `AI_MODEL`, `AI_EFFORT` (`staging.env` only) | every workflow that runs an agent ([guide](ai.md#agents-in-workflows))                      |

The remaining repository variables are written by `infra/cloud/bootstrap`: `INFRA_ROLE_ARN`, `AWS_REGION`, `R2_ENDPOINT` and
`TOFU_STATE_BUCKET` (created or already known by OpenTofu, so a file would be a second copy), plus the public files bucket's `S3_BUCKET`, `S3_ENDPOINT` and
`VITE_CDN_URL` (read by `apps.yml` as `vars.*`, never from the files above). The `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`
secrets are also bootstrap-written GitHub secrets, not part of `.github/secrets/*.enc.yaml`.

Workflow secrets (signing keys, store credentials, Grafana, `DATABASE_URL`) live encrypted in `.github/secrets/` and are loaded by `.github/actions/sops-env` ([Secrets](secrets.md)). Third-party workflow actions are pinned to commit SHAs with version comments. The first-party
`hyoretsu/gh-actions` actions used by `ci.yml` track `@main`; pin them to a commit SHA once the
action repository's changes are pushed.

- **Nightly apps** build on a main push that affected the frontend, and publish once CI passes. By default only
  Windows, Linux and Android build, because macOS and iOS runners cost ten times a Linux one; set
  `NIGHTLY_APP_PLATFORMS` in `.github/vars/staging.env` (for example `all`, or `windows,linux,macos,android`) to
  change it. Each build publishes its own prerelease tagged `r<rev>` (where `<rev>` is the git commit count,
  `git rev-list --count HEAD`, keeping release history), and updates a barebones `nightly` prerelease with only
  `updater*.json` and `site*.json` so `releases/download/nightly/...` keeps working as a GitHub fallback alongside
  the CDN. Versions are `0.0.0-<rev>`, injected into the Tauri config overlay at build time; the file itself is untouched.
- **Stable apps** build Windows (cross-compiled on Linux), Linux, macOS, Android and iOS in
  parallel (maximum five) when `stable.yml` is dispatched, from the release commit it just tagged. `nightly.yml` dispatch can also build and publish desktop, Android, iOS or all platforms to the nightly channel; stable publishing happens exclusively through `stable.yml`
  (re-run its failed jobs to retry).
- Both channels wait for CI (nightly) or for the verified main images (stable).

Each build uploads installers, metadata and optional store bundle to Actions
artifacts (14-day retention). Published nightly runs delete their `app-*`
artifacts at the end of the run once every planned platform, the release and the
Google Play upload succeed, keeping them on partial/failed runs (for re-runs)
and on manual artifact-only dispatches. One downstream job verifies every built platform,
variant, version and source SHA, then uploads all public assets to a draft release
before publishing it. Assets include variant prefixes when configured, `builds.json` and
`SHA256SUMS`. Published stable versions cannot be overwritten. A failed draft
publication can be retried from the same tag, and a stable release always has every platform.

**A platform that fails does not hold the nightly back.** The nightly is published with the platforms that were built, its
notes name the missing ones and the run still ends as failed. Until the next complete nightly, a missing platform has no
download and its installed apps stay on their version; without Android nothing goes to Google Play, and without the build
that packs the site (the first planned platform, Windows by default) there is no site-only update. Re-running the failed
jobs publishes the same nightly again with what was missing, without repeating the Google Play upload; it is refused once a
newer nightly is out.

Native desktop signing/notarization is not configured here. Windows/macOS
installers may prompt users because they are unsigned.

## In-app updates

Installed Windows, Linux (AppImage) and macOS apps update themselves through
`tauri-plugin-updater`. `DesktopUpdateBanner` (mounted in `__root.tsx`) checks on
launch and every 6 hours and offers "Update and restart"; the periodic check never
restarts on its own, so open work is not lost. Before the UI mounts, `main.tsx` awaits
`installUpdateBeforeLaunch` (`native-updater.ts`): a pending release is downloaded, installed and the
app relaunched without asking (5 s check timeout; offline or any failure just starts the app). `.deb`/`.rpm` installs use their package
manager. iOS apps cannot update themselves: Apple only allows the App Store and TestFlight, which can both do it automatically.

**Site-only updates (every platform, iOS and Google Play installs included):** when the newest build of the channel has the same
native code as the installed app, only the changed site files are downloaded, in the background and without asking, through the
local plugin `frontend/src-tauri/plugins/site-update`. They are used from the next launch, and the full updaters stay out of it.

- **Publishing:** one build per variant (`PACK_SITE`, chosen by `plan-cd.py`) packs `frontend/dist` with
  `.github/scripts/site-update.py`: `site[-<variant>]_<version>.bin` holds every file gzipped on its own, and `site[-<variant>].json`
  holds the signed payload (build number, channel, native fingerprint, and the hash, size and byte range of each file) plus the
  bundle's address. Both go to the GitHub release and the CDN (`updates[/<variant>][/nightly]/site.json`).
- **Signature:** the payload is signed with the updater key (`TAURI_SIGNING_PRIVATE_KEY`). Without `TAURI_UPDATER_PUBKEY` the
  plugin is inert, as in local builds.
- **Same native code:** the fingerprint covers the committed files of `frontend/src-tauri` and `build-native.py`, the prepared
  `tauri.conf.json` and the settings listed in `site-update.py`, ignoring version numbers. When it differs, or the channel does
  (a nightly moving to stable), the full update runs instead. Changing anything native therefore costs every user a full update.
- **Download:** files the app already has are reused, the rest is fetched by HTTP range. A server that ignores ranges sends the
  whole bundle once.
- **Rollback:** the interface confirms that it started (`confirmSiteStarted`). A site that has not done so after two launches is
  dropped for the previous one, or for the embedded one, and that build is never tried again on that install. Installing a newer app
  always discards downloaded sites.
- **Tests:** `cargo test` in `frontend/src-tauri/plugins/site-update/core` (no Tauri or system webview needed; CI runs it in
  `checks.yml` whenever the frontend is affected) and
  `scripts/tests/site-update.integration.test.ts`.

**Android:** APKs installed from GitHub releases update through the local plugin
`frontend/src-tauri/plugins/android-update`, with the same banner, when the native code changed. It reads the channel's manifest (below), picks the APK of
the device's architecture (`android-aarch64`, `android-armv7`, `android-i686`, `android-x86_64`) and offers it when its
`versionCode` is higher than the installed one, so each channel always gets its newest build. The APK is downloaded, checked
(SHA-256, package name, `versionCode`) and installed:

- **First update, or Android 11 and older:** the banner offers it and the system installer asks the user. The first time,
  Android also asks to allow installs from the app.
- **Afterwards, on Android 12+:** nobody is asked. The update is staged in the background and installed after the app has
  been in the background for about 5 minutes, because installing closes the app (`SilentInstall.kt`). If Android refuses a
  build, the banner offers that one.

Google Play installs never do this: `build-native.py` adds the install permissions (`REQUEST_INSTALL_PACKAGES`,
`UPDATE_PACKAGES_WITHOUT_USER_ACTION`) to the APKs only, and the plugin reports nothing without them. If Play re-signs the app
with its own key, switching between a Play install and a GitHub APK needs an uninstall.

One-time setup (run locally; nothing leaves the machine automatically):

1. `bunx tauri signer generate -w ~/.tauri/updater.key` creates the signing key pair.
2. Add secrets `TAURI_SIGNING_PRIVATE_KEY` (file contents) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and set `TAURI_UPDATER_PUBKEY` (the
   `.pub` contents) in `.github/vars/<environment>.env`.
3. Never lose the private key: apps signed with another key can never update and
   need a manual reinstall.

How it works: `build-native.py` adds `plugins.updater` and
`bundle.createUpdaterArtifacts` through its CI config overlay, only for desktop
platforms and only when `TAURI_UPDATER_PUBKEY` is set, so local and unsigned builds
are unchanged. `apps.yml` does not use `tauri-action`, so `prepare-release.py`
assembles the manifests itself: one `updater[-<variant>].json` per variant (an app
without variants uses `updater.json`), listing each platform's signature and
asset URL, uploaded to the release with the installers.

The channel is compiled into the app through its updater endpoints, so each app follows its own channel:

| Build   | GitHub manifest                                      | CDN manifest                              |
| ------- | ---------------------------------------------------- | ----------------------------------------- |
| stable  | `releases/latest/download/updater[-<variant>].json`  | `updates[/<variant>]/latest.json`         |
| nightly | `releases/download/nightly/updater[-<variant>].json` | `updates[/<variant>]/nightly/latest.json` |

A stable release also replaces the nightly channel's manifests, so nightly installs update to the
stable build when it ships, whatever its number: `0.0.0-nightly.N` sorts above every earlier nightly and below any
`X.Y.Z`. From then on they run the stable build and follow the stable channel; going back to nightly means installing a
nightly again. Only the repository's latest stable release is served to stable installs, so nightlies never update them.
Until [plan 0055](../../plans/0055-backend-per-build-channel.md) is done, that update also moves the app from the staging
API to the production one: expect to sign in again.

**Private repositories:** installed apps cannot read GitHub releases, so the release job can mirror
payloads and manifests into the public files bucket. The bootstrap creates that bucket and writes everything the mirror
needs: the secrets `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` (a token limited to that bucket) and the repository
variables `S3_BUCKET`, `S3_ENDPOINT` and `VITE_CDN_URL` (`https://cdn.<base_domain>`; see [Public files](#public-files-bucket-and-cdn)).
Only the optional `S3_PREFIX` stays in `.github/vars/<environment>.env` (the same bucket the backend uses; the CDN serves the prefix root).
`apps.yml` reads the credentials from `secrets.*` and the rest from `vars.*`.
`publish-updater-cdn.py` uploads `updates[/<variant>][/nightly]/<version>/<payload>` and then the channel's
`latest.json` (skipping with a notice when unconfigured). After updating the manifests, it prunes older version
folders on that channel, keeping only the latest two (current + previous).
When `VITE_CDN_URL` is set, `build-native.py` lists the CDN manifest first and the GitHub one second;
the updater tries endpoints in order, so public repositories keep working without any bucket. The
signature protects integrity, so a public bucket is safe.

Without the CDN mirror, the repository (or the endpoint) must be reachable without authentication.
The shipped version must increase on every release: the updater only offers strictly higher versions.
The `desktop-updater` capability
(`frontend/src-tauri/capabilities/desktop-updater.json`) is desktop-only through
`platforms`, because the updater and process plugins are not compiled on mobile.

## Build cost (runner minutes)

GitHub bills Linux 1x, Windows 2x and macOS 10x. To spend the least:

- **Windows is cross-compiled on Linux** (`ubuntu-latest`) with `cargo-xwin`, LLVM/lld
  and NSIS (`--runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis`).
  Only the NSIS `-setup.exe` exists: MSI needs WiX and Windows. `cargo-xwin` and the
  downloaded Windows SDK are cached; bump `CARGO_XWIN_VERSION` deliberately.
- **macOS and iOS stay on `macos-latest`.** Tauri cannot produce a `.app`/`.dmg` or an Xcode project off
  macOS, so CI has no Linux path for them. A local xtool path for iOS is being set up ([iOS guide](ios.md)). Cost is
  limited by building only the published bundle (`--bundles dmg`), Rust/Bun caches, tag-only macOS/iOS builds by
  default (`NIGHTLY_APP_PLATFORMS`) and frontend-only nightly triggers.
- Each build only bundles what is published; `CARGO_INCREMENTAL=0` keeps caches small.
- **Nightly apps use a faster release profile** (`apps.yml`: thin LTO, 16 codegen units); stable keeps the smaller
  one of `Cargo.toml`. The Rust dependency caches hold the nightly profile and only nightly saves them; raise their
  `prefix-key` when that profile changes.
- **Old Actions caches are deleted after each nightly run** (`prune-caches.yml`): the newest of each kind stays per
  branch or open pull request. `bun run ci:caches` lists what would go, `bun run ci:caches --apply` deletes it.
- Android also caches Gradle. CI cancels superseded PR runs (publishing runs are never cancelled), caches the Postgres/Valkey/RabbitMQ
  test images, and only spawns the test
  jobs that will run (`detect` plans the matrix). Stable tags rerun nothing: images are
  retagged and only the apps are rebuilt (their embedded version must change).
- **Planning and bookkeeping jobs run on `ubuntu-slim`** (1 vCPU, 5 GB, unprivileged
  container, 15-minute limit, $0.002/min against $0.006 for `ubuntu-latest`; GitHub
  rounds each job up to a whole minute): `detect`, `plan`, `release`, `summary`,
  dashboards sync. Anything needing Docker, a privileged step or more than 15 minutes
  stays on `ubuntu-latest`. `.github/actionlint.yaml` registers the label for older
  `actionlint` releases.
- Every job has `timeout-minutes`, and the shared `.github/actions/setup-bun` action
  installs the pinned Bun, restores the package cache and optionally installs
  dependencies. Third-party actions are pinned by commit SHA.
- Docker images use a GHCR registry cache (`:buildcache`, `mode=max`) beside the GHA
  cache, so layers survive the 10 GB GitHub cache quota.

## Android signing and Play

Release builds require `ANDROID_KEYSTORE_BASE64` (base64 PKCS#12),
`ANDROID_KEYSTORE_PASSWORD` (store and key password), and `ANDROID_KEY_ALIAS`.
Without these, manual build-only runs create debug APKs; every publishing run (nightly or
stable) fails preflight.
Signed releases publish one APK per architecture (`--split-per-abi`; phones use `arm64`) and one unsplit AAB, which
Play splits per device. For a local release build against the
production API run `bun run tauri:android:build` (unsigned without `gen/android/keystore.properties`). Releases are optimized for size and
dev builds for build speed: see the Cargo profiles in `frontend/src-tauri/Cargo.toml`.

Generated Android projects are initialized after applying branding. Signing files
are temporary and removed with an `always()` step.

The pipeline sets compile/target SDK from `ANDROID_TARGET_SDK` in `apps.yml`
(currently 36) in the runner-generated Gradle file, including older tracked projects.
Runner build also pins AGP 8.9.1 with Gradle 8.11.1, compatible with API 36.
Update these together as Google Play target policy evolves.

`versionCode` (and the iOS `bundleVersion`) is the number of tens of seconds since the epoch, computed once per run by
`plan-cd.py` and supplied through a Tauri config overlay. Nightly and stable are separate workflows with separate run
counters, so only a shared clock guarantees that a stable build is newer than the nightlies before it: Android refuses to
install a lower code over a higher one. Retrying failed jobs keeps the run's number; a new run gets a higher one.

**One signing key for both channels.** Android also refuses an update signed with another key, so
`ANDROID_KEYSTORE_*` must hold the same key in the staging and prod SOPS files. CI checks it with nothing to set up: every
signed build records its certificate's public fingerprint in the release's `builds.json`, and each publishing run compares its
own key with the latest stable release and the current nightly before building anything. `stable.yml` does it first, before
tagging. If either channel's key changes, the run fails; the first release has nothing to compare with.

Google Play is part of the same pipeline instead of a separate promotion: the `play` job
runs after the GitHub release, downloads the signed AAB built **by that same run** (so no
artifact can expire before use), verifies it against the build metadata and uploads it: nightly
builds to the `beta` track (Google Play's open-testing track name), stable builds to `production`. The job always runs on a
published release (the app is assumed to exist in Play): `PLAY_SERVICE_ACCOUNT_JSON` is a SOPS secret, and the GitHub environments
`google-play-beta` and `google-play-production` gate it; add required reviewers to the production
environment so a stable tag waits for approval before reaching users. Uploads serialize across
runs. Retry failed upload jobs from the same run; never rebuild an already published version.

## iOS

Default iOS build runs on macOS with Xcode, initializes `gen/apple` if missing,
and builds an unsigned ARM64 simulator `.app`, distributed as
`ios-<variant>-simulator.tar.gz`. This is a real iOS compile, not a device IPA;
use an Apple Silicon simulator to run it. It needs no Apple Developer credentials.

Signing is inferred, there is no flag: with `APPLE_DEVELOPMENT_TEAM` (a key of `.github/vars/<environment>.env`) and the
secrets `IOS_CERTIFICATE` (base64 `.p12`), `IOS_CERTIFICATE_PASSWORD` and `IOS_MOBILE_PROVISION` (base64 App Store
provisioning profile) all present, the build is a device IPA; with none of them it is the unsigned simulator build, and a
partial set fails the build naming the missing keys. The profile must match the app identifier and signing team. Tauri imports
temporary signing material and exports with `app-store-connect`. The build number
uses the same monotonic scheme as Android, and signed builds keep the plain `X.Y.Z`
marketing version on every channel (App Store Connect rejects prerelease versions). IPA is
attached to the GitHub release; App Store Connect/TestFlight upload is not configured.

## Grafana dashboards and CI/CD telemetry (OpenTofu)

`infra/cloud/grafana` manages the project's folder (title `Zaimu`, optional uid from `GRAFANA_FOLDER_UID`), one `grafana_dashboard`
per `observability/grafana/dashboards/*.json` (`overwrite = true`, so dashboards previously pushed with curl are adopted by their
uid), and the CI/CD alert rule group (`infra/cloud/grafana/alerts.tf`, `grafana_rule_group.ci_cd`). State lives in the same R2 bucket (`zaimu/grafana.tfstate`). `.github/workflows/grafana-dashboards.yml` runs on changes to
the dashboards, the module or the workflow: a pull request (non-fork) only runs `tofu fmt -check`, `validate` and `plan`; a push to
`main` or a manual run also applies. Applies are never cancelled; only superseded pull request plans are. Without `GRAFANA_URL`
(`.github/vars/staging.env`) or `GRAFANA_TOKEN` (SOPS) the job skips with a notice.

`.github/workflows/ci-telemetry.yml` runs after each completed workflow (`workflow_run`) and invokes `.github/scripts/export-ci-otel.py`
to send OTLP/HTTP traces (workflow -> job -> queue/step spans for Tempo Gantt views) and metrics (workflow/job/step durations, queue time,
status, and estimated billable minutes for Prometheus) to `OTEL_EXPORTER_OTLP_ENDPOINT` (`.github/vars/staging.env`, with optional
`OTEL_EXPORTER_OTLP_HEADERS` in `.github/secrets/staging.enc.yaml`). When `OTEL_EXPORTER_OTLP_ENDPOINT` is unset, the job skips with a notice.
`observability/grafana/dashboards/ci-cd.json` visualizes those metrics and traces automatically on the next `grafana-dashboards.yml` apply.

No admin credential is needed. Once, by hand, in Grafana: create a service account with the **Editor** role, add a token and store
it with `sops set .github/secrets/staging.enc.yaml '["GRAFANA_TOKEN"]' '"<token>"'`. If `GRAFANA_FOLDER_UID` names a folder that
already exists, import it before the first apply (`tofu import grafana_folder.this <uid>` in `infra/cloud/grafana`, with
`GRAFANA_URL`, `GRAFANA_AUTH` and the R2 backend settings).

## Local verification

Validate workflows with `actionlint .github/workflows/*.yml`.
Planner and artifact assembly use Python's standard library and can be exercised
locally with temporary output/summary files and synthetic artifacts, without building
or publishing. Cross-platform signing, Xcode, Android SDK and real registry/store
uploads require their respective runners and configured credentials.

`stable.yml` pushes the release commit and tag to `main` itself (`[skip ci]`, so it does not trigger a nightly run). The release GitHub App must be allowed to push to `main`; the next version is chosen by the `version` input of the next release.

## Client address behind the proxies

Rate limits and session records use the address resolved by `backend/src/shared/infra/elysia/client-ip.ts`. A forwarding
header counts only when the connection comes from `TRUSTED_PROXIES`; the proxy decides the header, the API decides whom
to believe.

| Deployment | `TRUSTED_PROXIES`      | `CLIENT_IP_HEADER` | Why                                                                                                                               |
| ---------- | ---------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Kubernetes | `10.42.0.0/16`         | `cf-connecting-ip` | Traefik connects from the pod network and rewrites `X-Forwarded-For` and `X-Real-IP` with the address of the proxy in front of it |
| Compose    | Private network ranges | `x-real-ip`        | Caddy's `proxy` snippet sets it to the client address                                                                             |

The proxy must own the header. Traefik passes `CF-Connecting-IP` through unchanged, so whatever
is in front of it must overwrite the header: Cloudflare always does, and a Caddy that also accepts direct connections
needs `header_up CF-Connecting-IP {client_ip}` in the site's `reverse_proxy`. Otherwise whoever skips Cloudflare can
forge the address. With `TRUSTED_PROXIES`
empty or wrong, every client behind the proxy shares one rate limit. Change the range if the cluster's pod network is not
the k3s default.

## Kubernetes and Argo CD

Manifests live in `infra/kubernetes/` (Kustomize): `base/` holds the migrate hook, backend, worker, frontend and
Ingress (class `traefik`); `overlays/staging` (namespace `zaimu-staging`, image tag `nightly`,
`staging.zaimu.me` / `staging-api.zaimu.me`) and `overlays/prod` (namespace `zaimu`, tag `stable`,
`zaimu.me` / `api.zaimu.me`, 2 replicas of backend and frontend) only patch tag, hosts and replicas.
`infra/kubernetes/argocd/` has the `AppProject` and the two `Application`s (staging syncs automatically, prod manually).
Staging follows the `staging` branch, not `main`: the `Promote staging` job of `nightly.yml` moves it to a commit after
that commit's images are published, so a sync never runs a migration from an older image. Argo CD stamps the revision
on the pod templates (`zaimu.me/revision`), which restarts the pods on every promotion although the tag stays `nightly`.
Never commit to `staging` directly. After editing an `Application`, apply it with
`kubectl apply -f infra/kubernetes/argocd/staging.yaml` or `bun run cluster:bootstrap manifests`.
Migrations are an Argo CD `PreSync` Job (`zaimu-migrate`) running `bun run migrate:deploy`, equivalent to
the compose `migrate` service. Both environments read one Secret, `zaimu-env`, with the variables of
`backend/dev.enc.env` (`DATABASE_URL`, `BETTER_AUTH_*`, `REDIS_URL`, `RABBITMQ_URL`, ...); it is committed only encrypted
(`infra/secrets/<environment>.enc.yaml`, a `SopsSecret` turned into the Secret by sops-secrets-operator and applied
by a second Argo CD source): see [Secrets](secrets.md). From a clone, `bun run deploy:kubernetes --env <staging|prod>`
creates the namespace, applies the encrypted SopsSecret and the overlay with `kubectl`.

Ingress and TLS: traffic reaches the cluster through a Cloudflare Tunnel (which terminates public TLS), then the
host's Caddy (caddy-docker-proxy owns host ports 80/443), then k3s's bundled Traefik (Ingress class `traefik`), which
routes by `Host`. The overlays carry no `tls` block. Traefik is exposed as a single fixed NodePort for the whole
cluster, so projects never need to know each other's ports; each repository only declares an Ingress with its hosts.
Configure Traefik once per cluster in `/var/lib/rancher/k3s/server/manifests/traefik-config.yaml` (do not set
`disable: [traefik]` in `/etc/rancher/k3s/config.yaml`), then `sudo systemctl restart k3s`:

```yaml
apiVersion: helm.cattle.io/v1
kind: HelmChartConfig
metadata:
    name: traefik
    namespace: kube-system
spec:
    valuesContent: |-
        service:
          type: NodePort
        ports:
          web:
            nodePort: 30090
```

Caddyfile (`import cloudflare` provides the certificate; Caddy passes `Host` through unchanged):

```caddyfile
api.zaimu.me, staging-api.zaimu.me, staging.zaimu.me, zaimu.me {
    import cloudflare
    reverse_proxy host.containers.internal:30090
}
```

The tunnel's Public Hostnames point at Caddy like the other sites. Remove any old A/CNAME record with the same name
first so Cloudflare can create the tunnel CNAME.

Staging and prod must not share a database. The frontend is built once per commit, so staging web talks to
the API URL in its ConfigMap (see [API URL per environment](#api-url-per-environment)).
Production follows releases without an extra commit per release: `argocd/prod.yaml` uses `targetRevision: "*"`, so Argo CD
reads the manifests of the highest semver tag (`vX.Y.Z`), and the overlay keeps the moving `stable` image tag (`imagePullPolicy: Always`).
To release: run `stable.yml`, then sync `zaimu` (the sync also restarts nothing by itself when only the image changed:
run `kubectl -n zaimu rollout restart deploy` afterwards, or sync with a manifest change). Rollback is syncing an older tag
with `argocd app set zaimu --revision vX.Y.Z`, but the `stable` image is not versioned: pin a digest or `X.Y.Z` in the overlay
only when an exactly reproducible rollout is required.

## Infrastructure (OpenTofu)

`infra/cloud/` holds the cloud resources as OpenTofu (`modules/webhook-edge`, `modules/webhook-domain`, `envs/staging`, `envs/prod`);
Kubernetes manifests and the Argo CD `Application`s stay in `infra/kubernetes/`. `.github/workflows/infra.yml`:

- **Pull request** touching `infra/cloud/` or `backend/src/lambda/`: `tofu fmt -check`, `validate` and `plan` (the bundle comes from `bunx turbo run export --filter=backend`). Nothing is applied.
- **Push to `main`**: `plan` and `apply` of `envs/staging` with the saved plan.
- **Production**: only by `workflow_dispatch` with `prod: true`, behind the `infra-prod` environment (required reviewers). `destroy` is never run by a workflow.

State lives in a Cloudflare R2 bucket through the `s3` backend, one key per environment (`zaimu/staging/webhook-edge.tfstate`, `zaimu/prod/webhook-edge.tfstate`; nothing has been applied in the environment directories yet, only the bootstrap, so no state migration is needed) (`use_lockfile`; R2 implements the conditional writes it needs, but the lock
was never exercised against R2: test two concurrent applies before relying on it). R2 has no bucket versioning, so a corrupted
state cannot be rolled back: copy it elsewhere periodically.

### Webhook edge and its stable domain

Each environment applies `modules/webhook-edge` (SQS queue and DLQ, the Lambda behind a function URL, alarms, and the worker's IAM
user `<name_prefix>-worker` with the consume policy attached and an access key) and `modules/webhook-domain`. Lambda function URLs
cannot take custom domains, so a Cloudflare Worker forwards every request (method, headers, body, query) to the function URL, prepending the `/webhooks` path prefix the Lambda serves (public URLs are `https://<host>/<source>`), and
is attached with a Workers custom domain (DNS record and certificate included) to `webhook.<base_domain>` (prod) or
`staging-webhook.<base_domain>` (staging: free certificates cover one subdomain level, so not `webhook.staging.<domain>`).
Replacing the Lambda never changes the public URL. CI needs `CLOUDFLARE_API_TOKEN` (secret), `CLOUDFLARE_ACCOUNT_ID` and `BASE_DOMAIN`
(variables, passed as `TF_VAR_*`); the bootstrap writes all three.

**Alarms.** Each environment has two CloudWatch alarms, on the age of the oldest message and on a non-empty DLQ. They
notify the SNS topics listed in `ALARM_TOPIC_ARNS` of `.github/vars/<environment>.env` (a JSON list, passed as
`TF_VAR_alarm_topic_arns`). The list is empty, so nobody is notified until a topic is created in the bootstrap's region,
subscribed to and added there.

The app's hostnames (`zaimu.me`, `api.`, `staging.`, `staging-api.`) are not managed by OpenTofu: the shared Cloudflare Tunnel routes
them and creates their DNS records from the dashboard. A new app hostname needs a route added there (Zero Trust > Networks >
Tunnels > the tunnel > Routes).

### Public files bucket and CDN

The bootstrap creates the project's public files bucket, an R2 bucket named after the project (`zaimu`, `prevent_destroy`),
served by the R2 custom domain `cdn.<base_domain>` (variable `base_domain`, required: `TF_VAR_base_domain` in `infra/cloud/bootstrap.enc.env`; the zone is looked up by name and
Cloudflare creates the DNS record). It holds the backend's public uploads (`S3_PREFIX` is an optional folder) and the Tauri
updater payloads under `updates[/<variant>][/nightly]/...` (pruned on publish to the latest two versions per channel). A scoped token with object
read/write on that bucket alone is created; its S3 credentials (access key id = token id, secret = sha256 of the token value, like the
state token) become the GitHub secrets `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`, and the variables `S3_BUCKET`, `S3_ENDPOINT` and
`VITE_CDN_URL` are written next to them. The same values are saved to the gitignored `tmp/infra/files.env` (mode 600, with
`S3_PUBLIC_URL=https://cdn.<base_domain>`): paste them into the runtime env files (`infra/secrets/<environment>.enc.yaml`,
through `sops`).

The bucket's CORS policy (`infra/cloud/bootstrap/cdn-cors.tf`) lets the web app load fonts and fetch files from the CDN. Its origins
are the `VITE_APP_URL` of every `.github/vars/<environment>.env` plus the variable `cdn_allowed_origins`, for apps served on several
domains; with neither, no policy is created. After changing it, run `bun run infra:bootstrap apply` and purge the CDN cache of the files
already served, because cached responses keep the old headers.

### Setup

1. **Prerequisites, by hand, once:**
    - An account-level Cloudflare token (`CLOUDFLARE_API_TOKEN`) with Account → Workers R2 Storage: Edit, Account → Workers Scripts: Edit,
      Account → Account API Tokens: Edit, Zone → Zone: Read and Zone → DNS: Edit on the project's zone (the bootstrap creates scoped
      tokens for CI and for the files bucket, so CI never gets this one; the R2 custom domain creates the `cdn.` DNS record). The
      scoped CI token it creates (Workers Scripts edit, Zone read, DNS edit, Workers Routes edit on that zone) can only grant what
      this token holds, hence Workers Scripts: Edit, and Zone → Workers Routes: Edit. Also needed: the account id.
    - A GitHub token that administers the repository (`GITHUB_TOKEN`: environments, variables, secrets and, for the branch ruleset,
      Administration) and your numeric user id. Rulesets on a private repository need a GitHub plan that supports them; without one,
      pass `-var protect_default_branch=false`.
      Both tokens go in `infra/cloud/bootstrap.enc.env` (`sops infra/cloud/bootstrap.enc.env`, dotenv format; recipients: your
      personal age key only, see `.sops.yaml`). The state passphrase (`TF_SECRET`) may live there too; see the trade-off below.
    - AWS credentials able to create IAM roles and OIDC providers (`AdministratorAccess` or `IAMFullAccess`), as a CLI profile
      named `tofu`. Check with `aws sts get-caller-identity --profile tofu`: the `Account` must be the Zaimu account.
      The CLI assumes the role from `role_arn` plus `source_profile`, but the OpenTofu AWS provider (Go SDK) does not read
      `login_session` (`aws login`) profiles nor prompt for MFA, and fails with "No valid credential sources found". So hand it the
      credentials the CLI resolved (step 2). Example `~/.aws/config` (Zaimu account reached by a role from a personal account):

        ```ini
        [profile personal]
        sso_session = personal
        sso_account_id = <PERSONAL_ACCOUNT_ID>
        sso_role_name = AdministratorAccess
        region = us-east-2

        [sso-session personal]
        sso_start_url = https://<your-portal>.awsapps.com/start
        sso_region = us-east-2
        sso_registration_scopes = sso:account:access

        [profile tofu]
        role_arn = arn:aws:iam::<ZAIMU_ACCOUNT_ID>:role/Aran
        source_profile = personal
        region = us-east-2
        role_session_name = tofu
        # mfa_serial = arn:aws:iam::<PERSONAL_ACCOUNT_ID>:mfa/<device>   # only if the role requires MFA
        ```

        Log in to the source profile (`aws sso login --profile personal`) whenever the session expires. If the source is an IAM
        user with access keys instead of SSO, replace the `personal` blocks with `[profile personal]` holding
        `aws_access_key_id`/`aws_secret_access_key` in `~/.aws/credentials`.

    - `gh` (GitHub CLI), `age-keygen` and `sops` installed: the bootstrap creates the per-project SOPS keys (`SOPS_AGE_KEY_STAGING` and
      `SOPS_AGE_KEY_PRODUCTION`, which `infra.yml` needs to decrypt `.github/secrets/*.enc.yaml`) itself, see step 2.
2. **Bootstrap** (a person, locally, local state, never from the workflow because it creates the role the workflow assumes).
   One module, `infra/cloud/bootstrap`, with one state.

    ```sh
    # TF_SECRET (the state passphrase; scripts/with-secrets.ts expands it into TF_ENCRYPTION) lives in infra/cloud/bootstrap.enc.env,
    # or `export TF_SECRET='<long random passphrase>'` in your shell instead.
    # TF_VAR_cloudflare_account_id and TF_VAR_prod_reviewer_ids live in infra/cloud/bootstrap.enc.env (add other variables there as TF_VAR_<name>:
    # TF_VAR_base_domain (required); github_owner, github_repository and name_prefix come from the `origin` remote on their own)
    # CLOUDFLARE_API_TOKEN and GITHUB_TOKEN: each one comes from infra/cloud/bootstrap.enc.env, else from your shell, else from a local .env
    # AWS credentials come from the `tofu` profile and ask for the MFA code.
    # Without them (press Enter at the MFA prompt, or Ctrl+C during the login) `plan` and `apply` warn in red and skip every AWS resource;
    # `--no-aws` skips them without trying to log in.

    # First repository of the AWS and Cloudflare accounts: creates the OIDC provider and the R2 state bucket.
    bun run infra:bootstrap apply

    # Any other repository, or this one after losing its state: the two account-wide objects already exist, so import them.
    bun run infra:bootstrap adopt
    ```

    `apply` and `adopt` first run `scripts/sops-keys.ts` (also `bun run sops:keys`; skip it with `--no-keys`). For each environment with
    SOPS files (staging: `SOPS_AGE_KEY_STAGING`; prod: `SOPS_AGE_KEY_PRODUCTION`) it looks at two things: the key file
    `~/.config/sops/age/<repo>-<environment>.txt` on this machine and the secret in GitHub. When neither exists it generates the key
    (`age-keygen -pq=false`, mode 600), grants its public key on that environment's SOPS files (`sops:add`, which re-keys them; you must
    be a current recipient) and stores the private key as the GitHub secret with `gh secret set`. When they exist it does nothing,
    and when only GitHub has the secret it warns instead of generating (a new key would silently rotate it): restore the file from
    your password manager, or delete the secret in GitHub to rotate on purpose. The private keys never enter the OpenTofu state, and
    the step never prints them. Back the key files up, and give the cluster operator both (`secrets.md`, Kubernetes).

    The module also creates the ruleset `protect-default-branch` (`protect_default_branch`, default true): the default branch needs
    an approving review, Code Owners included (`.github/CODEOWNERS` covers `.sops.yaml`, `*.enc.*`, `.github/` and `infra/`), with the
    repository admin role and the release GitHub App allowed to bypass. The stable release job pushes the version commit and tag with
    that app's token (GitHub rejects the built-in GitHub Actions app as a bypass actor, and deploy keys are not an option): see
    [GitHub Apps](#github-apps).

    <a id="github-apps"></a>**GitHub Apps.** GitHub has no API to create them, so OpenTofu cannot either. `bun run infra:bootstrap apps`
    does all but the click: it prints a local address where you confirm each app on GitHub, stores its id and private key encrypted in
    `infra/cloud/bootstrap.enc.env` and waits until you install it on this repository only. Run `apply` afterwards: it creates the
    secrets, environments and the ruleset bypass from those values. Then commit `bootstrap.enc.env` and the state.
    GitHub takes an app's logo only on its settings page, so the command prints that address, the project's root `icon.png` to upload there and the badge colour read from the icon's edge, which hides its outline.

    | App                | Permissions                    | Used by                                                                                                                                                                            |
    | ------------------ | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | `<repo>-release`   | Contents: write                | `stable.yml`; bypasses the protection of the default branch                                                                                                                        |
    | `<repo>-workflows` | Contents, Pull requests: write | any workflow that opens pull requests, today `split-slow-tests.yml` and `fix-ci.yml` ([guide](ai.md#agents-in-workflows)), through the `workflows-app` environment; never bypasses |

    `scripts/bootstrap.ts` runs `tofu` inside `infra/cloud/bootstrap` through `scripts/with-secrets.ts`; `plan`, `import`, `output`
    and any other `tofu` subcommand pass through (`bun run infra:bootstrap plan`). Confirm the account with
    `aws sts get-caller-identity` (the Zaimu account, `assumed-role/<role>`) before applying.

    The module has two parts. The account-wide part is the R2 bucket (`tofu` by default, `-var state_bucket=...` to change; every
    repository keeps its own `key` inside it) and the GitHub OIDC provider (AWS allows one per account): `adopt_account=false`
    (default) creates them, `adopt_account=true` imports them through `import` blocks (rerunning with the flag after the import is a
    no-op). Both have `prevent_destroy` and ignore attribute drift, since every repository's state points at them. The
    per-repository part creates a bucket-wide R2 API token (its S3 credentials are written to the GitHub secrets `R2_ACCESS_KEY_ID`
    and `R2_SECRET_ACCESS_KEY`, and to the gitignored `tmp/r2-credentials.env` so you can recover them; `bun run infra:outputs` reuses that file), the `zaimu-infra` role
    (limited to `zaimu-*` SQS, Lambda, IAM roles, policies and worker users, logs and alarms), the environments `infra-plan`,
    `infra-staging`, `infra-prod` (reviewers on prod), a second scoped Cloudflare token for CI (secret `CLOUDFLARE_API_TOKEN`:
    Workers scripts of the account plus Zone read, DNS and Workers routes edit on the zone only), the public files bucket (see
    above) and the variables `INFRA_ROLE_ARN`, `AWS_REGION`, `R2_ENDPOINT`, `TOFU_STATE_BUCKET`, `CLOUDFLARE_ACCOUNT_ID`,
    `BASE_DOMAIN`. For another repository, copy
    `bootstrap` with its own `base_domain` (`github_repository` and `name_prefix` follow that checkout's `origin` remote).

    `apply` prints no outputs: it ends by running `infra:outputs`, which saves the ARN of the role CI assumes (`INFRA_ROLE_ARN`) to the gitignored `tmp/infra/bootstrap.env`.

    The bootstrap state is encrypted by OpenTofu itself (`encryption` block, AES-GCM with a key derived from the passphrase in
    `TF_SECRET`, expanded into `TF_ENCRYPTION`; `enforced = true` rejects a plaintext state). Commit
    `infra/cloud/bootstrap/terraform.tfstate` after each apply; backups (`*.backup`) stay ignored. The state holds the R2
    credentials, so the passphrase is the only thing protecting them: keep a copy in a password manager and use the same one on every run. Keeping it in `bootstrap.enc.env` is
    allowed (it is read like the tokens), but then the state is only as safe as your age key, since the state and the passphrase
    both sit in the repository: prefer your shell or `.env` when the age key is shared or less protected than the password manager. Losing it loses the state (rerun with
    `adopt_account=true`; the per-repository resources then fail on what already exists, so import those too); a wrong one makes
    `tofu` fail without touching the file. There is no lock and encrypted files cannot be merged: apply from one machine at a time.
    Git history keeps every committed version, so rotate the R2 token if the passphrase ever leaks.

    Rerunning the module only syncs it with the code, **as long as its committed state is kept**.

3. **Webhook secret:** set `POLP_WEBHOOK_SECRET` with `sops .github/secrets/staging.enc.yaml` (and `prod.enc.yaml`) and commit; the
   workflow reads it from there. It still lands in the OpenTofu state, so keep the R2 bucket private.
4. After the first workflow apply, run `bun run infra:outputs [bootstrap|staging|prod|all] [--write]` (`infra:bootstrap apply` and `adopt` also run it at the end, skipping environments not applied yet). It reads the remote state (R2 credentials from
   `tmp/r2-credentials.env`, bucket and endpoint from `gh variable get`) and writes the gitignored `tmp/infra/<env>.env` (mode 600,
   it holds a secret) with `WEBHOOK_URL` (host only), `WEBHOOK_URL_POLP`, `WEBHOOK_QUEUE_URL` and the worker's `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and
   `AWS_REGION`. With `--write`, `WEBHOOK_QUEUE_URL` and the worker's `AWS_*` are also stored in the environment's committed
   SopsSecret (`infra/secrets/<env>.enc.yaml`) through `sops set --value-stdin`; values are never printed and the consume policy
   is already attached to the worker's IAM user. Commit the re-encrypted files. What remains, by hand:
    - register `WEBHOOK_URL_POLP` once in the Polp dashboard: it is the stable `https://<host>/polp` (the Worker adds the `/webhooks`
      prefix the Lambda serves) and no longer changes when the Lambda is replaced;

    The `infra.yml` job summary prints only the public `WEBHOOK_URL`, `WEBHOOK_URL_POLP` and `WEBHOOK_QUEUE_URL`, never a credential. The worker's access
    key lives in the environment's state (like `POLP_WEBHOOK_SECRET`): keep the R2 bucket private, and rotate it by tainting
    `module.webhook_edge.aws_iam_access_key.worker` (`tofu apply -replace=...` from a trusted machine) and rerunning `infra:outputs`.

    Each environment names its resources `zaimu-<environment>` through `name_prefix`. Changing `name_prefix` replaces the resources
    (new queue URL and worker user, same public webhook URL): update `WEBHOOK_QUEUE_URL` and the worker's `AWS_*`.
