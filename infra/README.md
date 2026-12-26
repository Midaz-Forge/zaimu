# Infrastructure

Everything that describes where Zaimu runs, grouped by what it provisions:

- `cloud/`: cloud resources as OpenTofu (`account/` and `project/` applied by hand, `modules/webhook-edge`, `modules/webhook-domain`, `envs/staging`, `envs/prod`, `grafana` for the dashboards).
- `kubernetes/`: Kustomize manifests (`base/`, `overlays/`) and the Argo CD `AppProject` and `Application`s (`argocd/`).
- `compose/`: files mounted by `compose.production.yaml`.

Delivery rules: [`docs/development/cd.md`](../docs/development/cd.md).

Local, read-only check of the cloud code (never apply from a laptop):

```sh
bunx turbo run export --filter=backend  # builds backend/out/lambda/webhooks/index.mjs
cd infra/cloud/envs/staging
tofu init -backend=false && tofu validate
```
