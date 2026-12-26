# Credentials of .github/workflows/split-slow-tests.yml and fix-ci.yml: Claude Code (through the OmniRoute gateway) splits slow test
# files or fixes a failed CI run, and an app opens the pull request. Two environments, both usable only from the default branch, so no job sees the gateway key and the app's
# key together. Without all four values nothing is created and the workflows skip themselves.
locals {
  ai_workflows = nonsensitive(alltrue([
    var.omniroute_url != null,
    var.omniroute_api_key != null,
    var.ai_workflows_app_id != null,
    var.ai_workflows_app_private_key != null,
  ]))
  ai_workflows_environments = local.ai_workflows ? toset(["ai-workflows-agent", "ai-workflows-pr"]) : toset([])
}

resource "github_repository_environment" "ai_workflows" {
  for_each    = local.ai_workflows_environments
  repository  = data.github_repository.this.name
  environment = each.key
  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "ai_workflows" {
  for_each       = local.ai_workflows_environments
  repository     = data.github_repository.this.name
  environment    = github_repository_environment.ai_workflows[each.key].environment
  branch_pattern = data.github_repository.this.default_branch
}

resource "github_actions_environment_secret" "omniroute_url" {
  count       = local.ai_workflows ? 1 : 0
  repository  = data.github_repository.this.name
  environment = github_repository_environment.ai_workflows["ai-workflows-agent"].environment
  secret_name = "OMNIROUTE_URL"
  value       = var.omniroute_url
}

resource "github_actions_environment_secret" "omniroute_api_key" {
  count       = local.ai_workflows ? 1 : 0
  repository  = data.github_repository.this.name
  environment = github_repository_environment.ai_workflows["ai-workflows-agent"].environment
  secret_name = "OMNIROUTE_API_KEY"
  value       = var.omniroute_api_key
}

resource "github_actions_environment_secret" "ai_workflows_app_id" {
  count       = local.ai_workflows ? 1 : 0
  repository  = data.github_repository.this.name
  environment = github_repository_environment.ai_workflows["ai-workflows-pr"].environment
  secret_name = "AI_WORKFLOWS_APP_ID"
  value       = var.ai_workflows_app_id
}

resource "github_actions_environment_secret" "ai_workflows_app_private_key" {
  count       = local.ai_workflows ? 1 : 0
  repository  = data.github_repository.this.name
  environment = github_repository_environment.ai_workflows["ai-workflows-pr"].environment
  secret_name = "AI_WORKFLOWS_APP_PRIVATE_KEY"
  value       = base64decode(var.ai_workflows_app_private_key)
}
