# The app with which workflows push branches and open pull requests: those opened with GITHUB_TOKEN do not start CI. Its key lives in an
# environment usable only from the default branch. Without both values nothing is created.
locals {
  workflows_app = nonsensitive(var.workflows_app_id != null && var.workflows_app_private_key != null)
}

resource "github_repository_environment" "workflows_app" {
  count       = local.workflows_app ? 1 : 0
  repository  = data.github_repository.this.name
  environment = "workflows-app"
  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "workflows_app" {
  count          = local.workflows_app ? 1 : 0
  repository     = data.github_repository.this.name
  environment    = github_repository_environment.workflows_app[0].environment
  branch_pattern = data.github_repository.this.default_branch
}

resource "github_actions_environment_secret" "workflows_app_id" {
  count       = local.workflows_app ? 1 : 0
  repository  = data.github_repository.this.name
  environment = github_repository_environment.workflows_app[0].environment
  secret_name = "WORKFLOWS_APP_ID"
  value       = var.workflows_app_id
}

resource "github_actions_environment_secret" "workflows_app_private_key" {
  count       = local.workflows_app ? 1 : 0
  repository  = data.github_repository.this.name
  environment = github_repository_environment.workflows_app[0].environment
  secret_name = "WORKFLOWS_APP_PRIVATE_KEY"
  value       = base64decode(var.workflows_app_private_key)
}
