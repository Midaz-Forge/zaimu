# Secrets (SOPS + age)

Every secret of staging, prod and the GitHub workflows is committed **encrypted** with
[SOPS](https://github.com/getsops/sops) and [age](https://github.com/FiloSottile/age). Plaintext never enters the
repository: the pre-commit validator rejects `.env` files, `*.dec.*` files and `*.enc.*` files that are not SOPS
output, and agents cannot write `*.enc.*` or `*.dec.*` (`scripts/agent-hooks/block-generated-edits.ts`).

## Files

| File                                            | Consumer                                                                                      | Decrypted by                                      | age recipients    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------- | ----------------- |
| `infra/secrets/staging.enc.yaml`                | SopsSecret `zaimu-env`, namespace `zaimu-staging` (Argo CD); consulted for Compose            | sops-secrets-operator                             | personal, staging |
| `infra/secrets/prod.enc.yaml`                   | SopsSecret `zaimu-env`, namespace `zaimu` (Argo CD); `deploy:compose` decrypts it for Compose | sops-secrets-operator; `sops` in `deploy:compose` | personal, prod    |
| `.github/secrets/staging.enc.yaml`              | nightly and CI workflows                                                                      | `.github/actions/sops-env`                        | personal, staging |
| `.github/secrets/prod.enc.yaml`                 | stable workflows                                                                              | `.github/actions/sops-env`                        | personal, prod    |
| `backend/dev.enc.env`, `frontend/dev.enc.env`   | local `dev` (replaces `.env`)                                                                 | `sops-run`, `scripts/dev-up.ts`                   | personal          |
| `{backend,frontend,packages/sql}/local.enc.env` | per-person variables (replace `.env`); **untracked**                                          | same                                              | personal          |
| `infra/cloud/bootstrap.enc.env`                 | OpenTofu bootstrap (`bootstrap`)                                                              | `sops exec-env`                                   | personal          |

Each environment has **one** runtime file (`infra/secrets/<environment>.enc.yaml`): the same SopsSecret is applied
to Kubernetes and is the only source for the Compose deploy, so no variables are duplicated. Both files carry the same
key set (the union of the runtime variables); a key whose production value is not known yet stays empty and is ignored
by the operator and by compose.

`.sops.yaml` maps each path to its recipients. The private keys live **outside** the repository:
`~/.config/sops/age/personal.txt` (shared by all your projects) and `<repo>-staging.txt`/`<repo>-prod.txt` per project, created by
`bun run infra:bootstrap` (back them up offline: losing a key means losing every file it can decrypt). `~/.config/sops/age/keys.txt` is what `sops` reads by default; keep the keys you work with in it.
Keys are classic X25519 (`age-keygen -pq=false`): the operator's embedded SOPS does not read post-quantum recipients.

## Everyday use

```sh
sops infra/secrets/staging.enc.yaml   # edit in $EDITOR, re-encrypted on save
sops decrypt .github/secrets/staging.enc.yaml | less          # read only; never redirect to a file in the repository
sops set .github/secrets/staging.enc.yaml '["GRAFANA_TOKEN"]' '"value"'
```

- The Kubernetes files are a `SopsSecret` (`isindir.github.com/v1alpha3`); only `spec.secretTemplates` is encrypted
  (`encrypted_suffix: Templates`), so names and namespaces stay reviewable. Add a key under `stringData`.
- `.github/secrets/*.enc.yaml` hold flat string values. Empty values are skipped by the action, which keeps optional
  features off (Grafana sync, desktop updater, iOS signing). Binary material (keystore, `.p12`, provisioning profile)
  goes in as base64, exactly like the old GitHub secrets.
- Adding a recipient: `bun run sops:add <age1... public key> --to <selector>` (see below). Rotating a value
  that a removed recipient could read means changing the value itself, not only the recipients.

## Access: who can read, who can grant

`.sops.yaml` is only the configuration `sops` reads when it **creates** or **re-keys** a file. The real access list (the
recipients) lives in the header of each encrypted file, so editing `.sops.yaml` alone grants nothing. Adding a recipient
to a file takes `sops updatekeys`, which needs the private key of a **current** recipient: a person who cannot read a file
cannot add themselves to it. Granting access therefore always passes through someone who already has it, and the risk to
manage is review, not self-service. Keep `.sops.yaml` and `*.enc.*` under required review (CODEOWNERS plus branch
protection), and re-key only after confirming whose key it is.

`bun run onboard` ([guide](onboarding.md)) does step 1 below and prints the command of step 2 for the teammate to send you.

Adding a teammate or a new cluster/CI identity:

1. They generate their own key and send you only the public key (`age1...`): `age-keygen -pq=false -o ~/.config/sops/age/keys.txt`
   (`age-keygen -y <file>` prints the public key again). The private key never leaves their machine.
2. You grant exactly the files they need, `--to` takes a substring of a rule path (or `all`) and is required on purpose:

    ```sh
    bun run sops:add age1... --to dev --dry-run   # shows the rules and files it would touch
    bun run sops:add age1... --to dev             # asks, edits .sops.yaml, runs `sops updatekeys` on those files
    ```

    A developer usually gets `dev`; staging/prod files and `bootstrap.enc.env` stay with the owners. The command can be repeated
    safely, rejects private keys and post-quantum keys (SOPS does not read them), and never reads or prints a secret value.

3. Commit `.sops.yaml` and the re-keyed files together; the teammate pulls and runs `sops backend/dev.enc.env`.

Removing someone is manual on purpose: delete their key from `.sops.yaml`, run `sops updatekeys <file>`, then rotate the values
they could read (git history keeps the old ciphertext). Encrypted files do not merge by hand: on a conflict keep one side and
redo the other side's edit with `sops`.

## Local development and bootstrap

`bun run dev` in `backend` and `frontend` goes through [`sops-run`](https://www.npmjs.com/package/sops-run) (root dev dependency),
which decrypts `dev.enc.env` in memory and starts the command with those variables: no plaintext `.env` on disk. Each variable
resolves on its own, first match wins (change it with `--order`, see `sops-run --help`):

1. `dev.enc.env` (empty values are ignored);
2. the machine environment;
3. the local `.env`, which Bun and Vite load themselves for variables the process does not define.

A missing file, a missing `sops` or a failed decryption (no key) only skips step 1, with a one-line warning, so contributors and
CI without the key keep working with their own environment or `.env`.

`dev.enc.env` also serves as the package's `.env.example`; there are no `.env.example` files: it lists every variable the package
reads, in alphabetical order, each with a comment explaining it, even when its value is empty (per-person or optional variables).
Non-sensitive development defaults stay filled there; per-person values live in the gitignored `.env` or `local.enc.env`. The same
holds for every committed env file — SOPS-encrypted `.github/secrets/<environment>.enc.yaml`, `*.enc.env`, the Kubernetes
`SopsSecret`s and plain `.github/vars/<environment>.env` — and new variables are added there, with their comment, in the same
change that reads them. Sensitive and contributor-shared values are set only in SOPS files. SOPS keeps comments (encrypted) across
edits made through `sops`.

The per-person variables (database, Redis and RabbitMQ URLs, ports, local flags) that used to live in `.env` can be encrypted too, in
an untracked `local.enc.env` beside each `dev.enc.env` (`backend`, `frontend`, `packages/sql`; gitignored, same personal key), so no
plaintext env file has to exist. `sops-run` (1.1.0+) loads `local.enc.env` from the working directory automatically when present
(silently skipped otherwise, like `.env`) and layers it over the explicit files, so it wins over `dev.enc.env`; the `dev` scripts
only name `dev.enc.env` (`-l/--local <path>` adds other per-person files, `--no-local` disables it). The development stack (`bun run dev:up`, see [the dev stack guide](dev-stack.md)) reads the same two files
on the host and gives every container only its own variables; a container never sees `sops`, the age key or a plaintext `.env`.

Migrate an existing `.env` once with `bun run sops:migrate-env [package...]` (default: every package that has a `.env`):
each `<package>/.env` is unquoted like Bun and Vite do (SOPS would otherwise keep the quotes: a quoted `DATABASE_URL` then fails
with `getaddrinfo ENOTFOUND`), encrypted into `<package>/local.enc.env` (mode 600) and shredded. Values are piped to `sops` from
memory and never printed; an existing target is left alone unless `--force` is passed. Use `--shared` to migrate shared values
into the tracked `<package>/dev.enc.env` instead. Edit later with `sops <package>/local.enc.env`; keep the variables in
`dev.enc.env` in sync.

Other commands that need the variables (`test`, repair scripts) run the same way:
`sops-run dev.enc.env -- bun run bank-sync:resync`. `sops-run` also takes several files (dotenv, yaml, json, ini) and a
custom `--order`.

`infra/cloud/bootstrap.enc.env` holds `CLOUDFLARE_API_TOKEN`, `GITHUB_TOKEN` and `TF_SECRET`; the bootstrap `tofu apply` runs through the same
`scripts/with-secrets.ts`, a thin Zaimu wrapper over `sops-run` (same resolution, so each variable also falls back to the machine
environment and a local `.env`). It adds one thing: `TF_SECRET`, the OpenTofu state passphrase, is expanded into the `TF_ENCRYPTION`
key provider. `TF_SECRET` may also come from the machine environment (see `cd.md` for the trade-off of keeping it in SOPS). The AWS credentials come from the CLI (see `cd.md`).

## Service credentials

`bun run services:provision` (alias `db:provision`; also the `database` step of `bun run onboard`) provisions the services whose
connection URL key is listed in the committed SOPS files, and skips the rest:

`<role>` is `zaimu` in prod and `zaimu_staging`, `zaimu_dev` or `zaimu_test` elsewhere.

| Service    | URL key        | Admin URL variable                                                                                                                  | Provisioned                                                                                                                                                               |
| ---------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL | `DATABASE_URL` | `POSTGRES_ADMIN_URL`                                                                                                                | Role and database `<role>`; `LOGIN NOSUPERUSER NOCREATEROLE NOBYPASSRLS`, `CREATEDB` only for `test`, `REVOKE ALL ON DATABASE ... FROM PUBLIC` and on the `public` schema |
| MongoDB    | `MONGODB_URL`  | `MONGODB_ADMIN_URL`                                                                                                                 | User and database `<role>` with `dbOwner` on that database                                                                                                                |
| Redis      | `REDIS_URL`    | `REDIS_ADMIN_URL`                                                                                                                   | ACL user `<role>` with its own password (`+@all ~*`)                                                                                                                      |
| RabbitMQ   | `RABBITMQ_URL` | `RABBITMQ_ADMIN_URL` (`amqp(s)://` or `http(s)://` management API; derived or overridden with `?managementUrl=`/`?managementPort=`) | Vhost `<role>`, user with permissions on that vhost (`management` tag for `test` so the runner cleans its namespaced queues)                                              |
| Kafka      | `KAFKA_URL`    | `KAFKA_ADMIN_URL` (`kafka://user:pass@broker1:9092,broker2:9092?...`)                                                               | SCRAM credential through `kafka-configs` (or `KAFKA_CONFIGS_BIN`) and topic/group ACLs on the prefix `<role>.`                                                            |

The admin URLs come from the machine environment or a `$NAME` prompt in `bun run onboard database`; they are never stored. For
PostgreSQL the admin URL's database name is ignored: administration connects to the `postgres` maintenance database, and role
URLs use `<role>` on the same server. The generated credentials are written to the existing entries of
`infra/secrets/<environment>.enc.yaml`, `.github/secrets/<environment>.enc.yaml` and the local `backend/local.enc.env` and
`packages/sql/local.enc.env`; a service only writes to files that already list its key. The test credentials become the GitHub
secrets `DATABASE_TEST_URL`, `MONGODB_TEST_URL`, `REDIS_TEST_URL`, `RABBITMQ_TEST_URL` and `KAFKA_TEST_URL` (the test runner
consumes PostgreSQL, Redis and RabbitMQ). Existing stored credentials are reused on reruns. Kafka URLs use
`kafka://user:password@host1:port,host2:port?securityProtocol=SASL_SSL&saslMechanism=SCRAM-SHA-256` (the query parameters are
preserved for the app).

**An environment that already runs under another user or database is not migrated.** A stored URL whose user is not
`<role>` counts as missing, and provisioning replaces it with one for a new, empty database. Development
and staging share one database today ([rules](../engineering-rules.md#environments-sharing-one-database)) and stop sharing it.
Copy the data first, and review `git diff` before committing: the next deploy of that environment uses the new URL.

## Kubernetes (sops-secrets-operator)

`infra/kubernetes/argocd/sops-operator.yaml` installs the operator (Helm chart pinned) into namespace
`sops-operator`. The `SopsSecret` lives in `infra/secrets/<environment>.enc.yaml`, outside the Kubernetes tree:
each Argo CD `Application` has a second source pointing at `infra/secrets` filtered by `directory.include`
(`staging.enc.yaml` or `prod.enc.yaml`), so Argo CD applies the `SopsSecret` (which carries `metadata.namespace`) and the
operator creates `zaimu-env`. The Deployments, the worker and the PreSync migrate
Job keep reading `envFrom: zaimu-env`.

One-time bootstrap of a cluster, through `bun run cluster:bootstrap` (names are read from `infra/kubernetes`, so a copied
project needs no edits):

1. `bun run cluster:bootstrap keys` creates the namespace `sops-operator` and the Secret `sops-age-keys` from the age key
   files `~/.config/sops/age/<repo>-<env>.txt` present on the machine (`SOPS_KEYS_DIR` overrides the directory). Staging and
   prod run in the same cluster, so the operator holds both keys; the script pipes them to `kubectl` and never prints them.
2. Fill the real values, commit and push (before the Applications exist, so the staging Application never syncs the empty
   shipped files). When the environment already runs on a hand-made `zaimu-env`, `bun run sops:import-live <staging|prod>` rebuilds the environment's shared file from that live Secret (values piped to `sops encrypt`, never printed; it applies nothing; add `--from-namespace zaimu-prod` while the production Secret still lives in the former namespace). Otherwise: `sops infra/secrets/<env>.enc.yaml`.
3. `bun run cluster:bootstrap manifests` applies `infra/kubernetes/argocd/project.yaml`, `sops-operator.yaml` and the
   environment Applications.
4. Migrating from the hand-made Secret: delete `zaimu-env` right before the first sync (running pods keep their
   loaded environment). The PreSync migrate Job runs before the `SopsSecret` exists on the first sync, so create the
   Secret first with `bun run cluster:bootstrap first-sync <env>` (it runs `argocd app sync <app> --resource
isindir.github.com:SopsSecret:zaimu-env` for that environment), then sync normally. The same applies to a brand-new
   namespace. Traefik's cluster-wide NodePort configuration lives on the cluster node and stays manual ([CD guide](cd.md)).

The isolation between staging and prod is at the repository and CI level; inside the cluster the operator can decrypt
both. Do not commit the `SopsSecret` with empty required values to an environment that is already running: the operator
would replace the working Secret with them.

## Compose (production host)

There is no separate Compose secret file: `compose.production.yaml` gets its variables from the same
`infra/secrets/prod.enc.yaml` applied to Kubernetes. From a clone, run:

```sh
bun run deploy:compose --env prod
```

The script decrypts the SopsSecret in memory with `sops`, writes the variables to a temporary Compose override (mode 600,
in `XDG_RUNTIME_DIR` when available) and removes it as it exits, then runs `docker compose pull` and `up -d`. The deploy
machine needs `sops`, the `prod` age key (or `SOPS_AGE_KEY_FILE`) and `docker compose`; no plaintext `.env` remains. A
manual deploy through `.env` (filled by consulting `sops decrypt infra/secrets/prod.enc.yaml`) still works because the
compose `env_file` is optional.

## GitHub Actions

`.github/actions/sops-env` installs a pinned, checksum-verified SOPS, decrypts `.github/secrets/<environment>.enc.yaml`,
masks every value and exports the non-empty ones to the following steps. Before that it exports the environment's non-secret
settings from `.github/vars/<environment>.env` (plain committed dotenv, see [Continuous delivery](cd.md#per-environment-variables)); a secret wins on a clash. The only secrets left in GitHub for this are
`SOPS_AGE_KEY_STAGING` (the staging key) and `SOPS_AGE_KEY_PRODUCTION` (the prod key). `bun run infra:bootstrap apply` creates both when
they do not exist (`scripts/sops-keys.ts`, also `bun run sops:keys`): a key per project and environment at
`~/.config/sops/age/<repo>-<environment>.txt`, granted on that environment's files and stored with `gh secret set`, never in the OpenTofu state.

| Workflow                                                    | Environment                                                                                   |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `images.yml`, `grafana-dashboards.yml`, `infra.yml` staging | `staging`                                                                                     |
| `apps-plan.yml`, `apps.yml`, `apps-publish.yml`             | `inputs.channel` (`nightly` → `staging`, `stable` → `prod`), including the Google Play upload |
| `infra.yml` prod                                            | `prod`                                                                                        |

Not migrated, because they are needed before any decryption or are issued by GitHub: `GITHUB_TOKEN`, the OIDC role,
`R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY` (written by `infra/cloud/bootstrap`), and the four repository variables `bootstrap` writes (`INFRA_ROLE_ARN`, `AWS_REGION`, `R2_ENDPOINT`, `TOFU_STATE_BUCKET`).
Everything else non-secret lives in `.github/vars/*.env`.
Never call the action from a `pull_request` workflow that runs fork code. The Google Play environments
(`google-play-beta`, `google-play-production`) still gate the upload job by reviewers; only the service account JSON moved.
To change a value that a workflow needs, edit the encrypted file in a normal commit; secrets are read from the commit
the workflow runs on.
