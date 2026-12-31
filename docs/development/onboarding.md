# Onboarding

After cloning and running `bun install`:

```sh
bun run onboard          # asks what it needs and walks through what is missing
bun run onboard status   # only reports what is missing
```

Every step checks the current state first, so stop and repeat the command whenever you like. Name steps to run only those, even when
they look done: `bun run onboard aws secrets`. Outside the full walk, pass `--owner` where the role matters (`access`, `status`).

| Step        | Who      | Does                                                                                                                                                   |
| ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tools`     | everyone | lists the programs to install                                                                                                                          |
| `key`       | everyone | creates your age key, or uses the one you have, and puts it where `sops` looks                                                                         |
| `access`    | everyone | checks that your key opens the encrypted files; otherwise prints the command to send to someone who has access                                         |
| `env`       | everyone | creates an encrypted `local.enc.env` per package with the personal addresses listed in its `dev.enc.env`, asking for your database, Redis and RabbitMQ |
| `github`    | owner    | signs in to `gh`                                                                                                                                       |
| `aws`       | owner    | creates or renews the `tofu` AWS profile and shows the account it reaches                                                                              |
| `secrets`   | owner    | asks for the bootstrap credentials and, if you want, the development, CI and production secrets                                                        |
| `bootstrap` | owner    | creates the GitHub Apps, then runs `infra:bootstrap apply` or `adopt`                                                                                  |

`env` goes variable by variable: it only adds the ones missing from a package's `local.enc.env` and `.env`, and never changes a
filled one. An address already filled in another package or in the machine environment is reused without asking.

Each question starts with where its value is stored:

| Tag                                                   | File                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------ |
| `[local: <packages>]`                                 | `local.enc.env` of those packages, only on your machine                  |
| `[backend, dev]`, `[frontend, dev]`                   | `dev.enc.env` of the package, shared by the team                         |
| `[.github secret, staging]`, `[.github secret, prod]` | `.github/secrets/<environment>.enc.yaml`, read by the GitHub workflows   |
| `[bootstrap]`                                         | `infra/cloud/bootstrap.enc.env`, read by OpenTofu on the owner's machine |
| `[runtime, staging]`, `[runtime, prod]`               | `infra/secrets/<environment>.enc.yaml`, shared by Kubernetes and Compose |

GitHub variables (`.github/vars/<environment>.env`) are not secret and are edited by hand.

## Joining a project

You cannot grant yourself access: `access` prints `bun run sops:add <your public key> --to dev` for a teammate to run, commit and
push. The public key is safe to share; the private one never leaves your machine. The remaining steps work without access.

## Owning a project

- **New copy of the template:** its files are encrypted for the template's maintainer but hold no value. `access` offers to make you
  the only recipient, and refuses when any file already holds a value or `.sops.yaml` lists several people.
- **Secrets:** what you type is erased from the screen on Enter and values go straight to `sops`. Enter skips a value or accepts the suggestion; `@path` reads a file
  (certificates and keystores become base64). Copy `TF_SECRET` to a password manager. Kubernetes secrets open in your editor.
- **Bootstrap:** the only step that changes anything outside your machine. It asks first, and OpenTofu asks again after showing its
  plan. The permissions each credential needs are in the [continuous delivery guide](cd.md).

The script commits nothing: review `git diff` and commit the files it names. Settings that are not secret, such as the public URLs, go
in `.github/vars/<environment>.env` by hand. See the [secrets guide](secrets.md) for everyday use of the encrypted files.
