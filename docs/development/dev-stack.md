# Development stack

`compose.yaml` runs the development environment as four containers. Start it with `bun run dev:up` and stop it with
`bun run dev:down`; never with a bare `docker compose up`, which would recreate the services without their variables.

| Service    | Runs                                                       | Receives                                                                                     |
| ---------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `prepare`  | `bun install`, contract export, SDK generation, migrations | backend variables and the SQL package's `DATABASE_URL`; watches migrations                   |
| `backend`  | API (`src/main.ts`), routed to `zaimu-api.hyoretsu.com`    | `backend/dev.enc.env` + `backend/local.enc.env`                                              |
| `worker`   | `src/worker.ts`                                            | the same backend variables                                                                   |
| `frontend` | Vite, routed to `zaimu.hyoretsu.com`                       | `frontend/dev.enc.env` + `frontend/local.enc.env` only: no backend secret, no backend source |

`backend`, `worker` and `frontend` wait for `prepare` to be healthy. A change under `packages/sql/migrations` or
`packages/sql/src/prisma` restarts only `prepare` (`scripts/dev-migration-watch.sh`), which repeats the steps; the services reload
the new contract through their own watchers.

`backend` and `worker` restart on source changes (`bun --watch`). Bun does not watch files that a plugin's `onLoad` delivers,
so the instrumentation plugin watches `src`, `shared`, `packages/*/src` and the exported JSON in `packages/*/out` (the
database contract) itself (`packages/observability/src/plugin.ts`). A reload that fails to load recovers on the next change.

The `worker` has no port, so its healthcheck requires a consumer on every queue (`consumers`): one that is up but not consuming
is restarted after three failed checks, like any other unhealthy service.

## What `bun run dev:up` does

1. **Updates the dependencies** to the newest _patch_ releases of every workspace and commits them as
   `chore(deps): update dependencies to latest patch versions` (`scripts/dev-patch-update.ts`). Only releases older than seven
   days are considered, so a freshly published version is never pulled in. The step is skipped when a manifest or `bun.lock`
   already has uncommitted changes, and reverted if `bun install` or the commit hooks fail. Pass `--no-update` to skip it, or set
   `DEV_UPDATE_TARGET=minor` to also take minor releases (what the `^` ranges allow). Dependencies pinned to a prerelease are
   never updated. Packages that only work together (Kubb's `kubb`, `@kubb/core`, `@kubb/ast`) are listed in
   `scripts/dependency-groups.txt` and set to the first name's version; each member must be an exact direct dependency. Patches
   in `patchedDependencies` move to the new version automatically; a patch that no longer applies reverts the update.
2. **Decrypts the secrets on the host** (`dev.enc.env` and the untracked `local.enc.env` of each package, see
   [secrets](secrets.md)) and writes each service's variables to a compose override in `$XDG_RUNTIME_DIR` (a tmpfs, mode 0600).
   The override is deleted as soon as compose has created the containers. `sops` and the age key never enter a container, and
   there is no plaintext `.env` in the repository.
3. **Starts the stack.**

## Hardening

A compromised dev server is the realistic threat: Vite is reachable from the internet through the reverse proxy, and a
code-execution bug in it (the `__vite-browser-external` + `import.meta.glob` RCE of December 2026 wrote web shells into
`frontend/public`) gives an attacker everything its process can reach. Every service therefore runs as follows.

- Unprivileged user (`uid 1000`, rootless podman `keep-id`), `cap_drop: [ALL]`, `no-new-privileges`, read-only root filesystem.
- The repository is mounted **read-only and only the directories the service reads**. `.git`, `.github`, `docs`, `infra`,
  `plans` and `.claude` are never mounted, so a container cannot plant a git hook, a `package.json` script or a file the host later runs.
  The frontend gets no backend source.
- Everything a service must write is a named volume per mount point (handed to uid 1000 once by `volumes-init`) or a tmpfs:
  `node_modules` of every workspace (read-only for the services), `packages/sql/out`, `backend/out`, the generated SDK;
  Vite's cache and temp directories are tmpfs. The only writable host file is
  `frontend/src/routeTree.gen.ts`, which the TanStack Router plugin regenerates.
- `bun install` uses the host's bun cache (`BUN_INSTALL_CACHE_DIR`, default `~/.bun/install/cache`), mounted read-write into `prepare`
  only: the internet-facing `frontend` never sees it. A dependency install script running in `prepare` could therefore plant files in
  the cache that the host's own installs reuse; the 7-day cooldown of the patch update and the frozen lockfile limit that risk.
- `frontend` holds no secret of the backend. Without `sops` or the age key in any container, the encrypted `*.enc.env` files that
  are mounted with the source are inert.

Residual risks: a service can still reach the network (databases, the internet), and what `frontend` holds (its own variables) is
readable by code running in it. `routeTree.gen.ts` can be rewritten by a compromised `frontend`; it is tracked, so `git diff` shows it.

## Edge filter

The reverse proxy refuses the exploit shape on the public development hosts. The `vite_guard` matcher is imported by the `cloudflare_tls`
snippet in `/opt/caddy/snippets.conf` (outside the repo) and applies to every site automatically, so projects must not import `vite_guard`
themselves (it would define the matcher twice). Services publish through the host `proxy` snippet with the label
`caddy.import: "proxy {{upstreams PORT}}"` (`caddy.import_0: cloudflare` plus `caddy.import_1: "proxy ..."` where a service also needs the
`cloudflare` import), which adds compression, rate limiting, security headers, `vite_guard` and `X-Real-IP` instead of a bare `reverse_proxy`. A
`/@id/__vite-browser-external:` module id may only contain a bare module name. `/@fs/` is not blocked because the dev app loads files
through it. This is a stopgap; the fix is a patched Vite and keeping the dev server off the public internet where possible.

## Native app on the dev server

`bun run tauri:devserver <desktop|windows|android|ios>` builds a debug app, "Zaimu Dev", whose WebView loads the running Vite
server instead of embedded assets (`scripts/tauri-devserver.ts`). Install it once: frontend changes arrive through HMR, and only
changes to Rust, plugins, capabilities or native configuration need a rebuild. Extra options go to `tauri build`
(for example `android --target aarch64`).

`android` builds one APK per architecture, under
`frontend/src-tauri/gen/android/app/build/outputs/apk/<abi>/debug/` (phones use `arm64`).

The URL is `TAURI_DEVSERVER_URL`, else `VITE_APP_URL`. `sops-run` injects it from `frontend/local.enc.env`, like the database
URLs (see [secrets](secrets.md)); it is baked into the build. A phone needs an address it can reach: the public `https` host, or
`http://localhost:5173` with `adb reverse tcp:5173 tcp:5173` on Android.

- It installs beside the production app (identifier or application id suffixed with `.dev`). Both register `zaimu://`, so the
  system decides which one opens a link: Android asks and remembers a default; on desktop the last one registered wins.
- The app's origin is the dev server's, so cookies and CORS behave as in a browser; bugs specific to embedded assets do not show.
- Whoever controls that dev server runs code with the app's native permissions. Install it on your own devices only.
- `windows` needs `cargo-xwin`, NSIS, LLVM and the `x86_64-pc-windows-msvc` Rust target; `android` the SDK and NDK
  (`ANDROID_HOME`, `NDK_HOME`); `ios` macOS with Xcode and a signing team. Push delivery may not work under the `.dev` id.

## Troubleshooting

- `docker compose ps` shows health; logs: `docker compose logs -f backend`.
- Run the backend probes by hand: `docker compose exec backend sh /app/scripts/dev-healthcheck.sh api postgres rabbitmq redis`.
- A migration or startup failure shows in `docker compose logs prepare`; `prepare` restarts until it succeeds.
- A quoted value in a migrated `.env` must go through `scripts/dotenv-unquote.ts` (see [secrets](secrets.md)).
