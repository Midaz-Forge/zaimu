resource "github_actions_secret" "r2_access_key_id" {
  repository  = var.github_repository
  secret_name = "R2_ACCESS_KEY_ID"
  value       = local.r2_access_key_id
}

resource "github_actions_secret" "r2_secret_access_key" {
  repository  = var.github_repository
  secret_name = "R2_SECRET_ACCESS_KEY"
  value       = local.r2_secret_access_key
}

resource "github_actions_secret" "cloudflare_api_token" {
  repository  = var.github_repository
  secret_name = "CLOUDFLARE_API_TOKEN"
  value       = cloudflare_account_token.ci.value
}

resource "github_actions_secret" "s3_access_key_id" {
  repository  = var.github_repository
  secret_name = "S3_ACCESS_KEY_ID"
  value       = local.files_access_key_id
}

resource "github_actions_secret" "s3_secret_access_key" {
  repository  = var.github_repository
  secret_name = "S3_SECRET_ACCESS_KEY"
  value       = local.files_secret_access_key
}

locals {
  release_app = nonsensitive(var.release_app_id != null && var.release_app_private_key != null)
}

resource "github_actions_secret" "release_app_id" {
  count       = local.release_app ? 1 : 0
  repository  = var.github_repository
  secret_name = "RELEASE_APP_ID"
  value       = tostring(var.release_app_id)
}

resource "github_actions_secret" "release_app_private_key" {
  count       = local.release_app ? 1 : 0
  repository  = var.github_repository
  secret_name = "RELEASE_APP_PRIVATE_KEY"
  value       = base64decode(var.release_app_private_key)
}

data "github_repository" "this" {
  name = var.github_repository
}

resource "github_repository_environment" "plan" {
  repository  = data.github_repository.this.name
  environment = "infra-plan"
}

moved {
  from = github_repository_environment.beta
  to   = github_repository_environment.staging
}

moved {
  from = github_repository_environment.stable
  to   = github_repository_environment.prod
}

resource "github_repository_environment" "staging" {
  repository  = data.github_repository.this.name
  environment = "infra-staging"
}

resource "github_repository_environment" "prod" {
  repository  = data.github_repository.this.name
  environment = "infra-prod"
  reviewers {
    users = var.prod_reviewer_ids
  }
}

# Anyone who can change `.sops.yaml`, `*.enc.*`, workflows or infra reaches the secrets, so those paths need the Code Owners'
# review (.github/CODEOWNERS). Repository admins (the maintainer) and the release GitHub App bypass the pull request requirement;
# everyone else goes through a reviewed pull request.
resource "github_repository_ruleset" "default_branch" {
  count       = var.protect_default_branch ? 1 : 0
  name        = "protect-default-branch"
  repository  = data.github_repository.this.name
  target      = "branch"
  enforcement = "active"

  conditions {
    ref_name {
      include = ["~DEFAULT_BRANCH"]
      exclude = []
    }
  }

  bypass_actors {
    actor_id    = 5 # repository role: admin
    actor_type  = "RepositoryRole"
    bypass_mode = "always"
  }

  # The release job (.github/workflows/stable.yml) pushes the version commit with a token of this GitHub App; GitHub does not accept
  # the built-in GitHub Actions app as a bypass actor, and deploy keys are not available here.
  dynamic "bypass_actors" {
    for_each = var.release_app_id == null ? [] : [var.release_app_id]
    content {
      actor_id    = bypass_actors.value
      actor_type  = "Integration"
      bypass_mode = "always"
    }
  }

  rules {
    deletion         = true
    non_fast_forward = true

    pull_request {
      required_approving_review_count = 1
      require_code_owner_review       = true
      dismiss_stale_reviews_on_push   = true
    }
  }
}

locals {
  actions_variables = {
    AWS_REGION            = var.region
    BASE_DOMAIN           = var.base_domain
    CLOUDFLARE_ACCOUNT_ID = var.cloudflare_account_id
    R2_ENDPOINT           = local.r2_endpoint
    S3_BUCKET             = cloudflare_r2_bucket.files.name
    S3_ENDPOINT           = local.r2_endpoint
    TOFU_STATE_BUCKET     = var.state_bucket
    VITE_CDN_URL          = "https://${local.cdn_domain}"
  }
}

resource "github_actions_variable" "this" {
  for_each      = local.actions_variables
  repository    = data.github_repository.this.name
  variable_name = each.key
  value         = each.value
}

# Apart from the others because it is the only one that needs AWS: `--no-aws` (scripts/bootstrap.ts) leaves it out, not all of them.
resource "github_actions_variable" "infra_role_arn" {
  repository    = data.github_repository.this.name
  variable_name = "INFRA_ROLE_ARN"
  value         = aws_iam_role.infra.arn
}

moved {
  from = github_actions_variable.this["INFRA_ROLE_ARN"]
  to   = github_actions_variable.infra_role_arn
}
