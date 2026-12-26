# Credentials of the workflows that run Claude Code through the OmniRoute gateway (split-slow-tests.yml, fix-ci.yml). Separate from the
# app that opens their pull requests (workflows-app.tf), so no job sees both keys. Without the gateway and the app nothing is created
# and the workflows skip themselves: they run when this environment exists.
locals {
  ai_workflows = local.workflows_app && nonsensitive(var.omniroute_url != null && var.omniroute_api_key != null)
}

resource "github_repository_environment" "ai_workflows" {
  count       = local.ai_workflows ? 1 : 0
  repository  = data.github_repository.this.name
  environment = "ai-workflows"
  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "ai_workflows" {
  count          = local.ai_workflows ? 1 : 0
  repository     = data.github_repository.this.name
  environment    = github_repository_environment.ai_workflows[0].environment
  branch_pattern = data.github_repository.this.default_branch
}

resource "github_actions_environment_secret" "omniroute_url" {
  count       = local.ai_workflows ? 1 : 0
  repository  = data.github_repository.this.name
  environment = github_repository_environment.ai_workflows[0].environment
  secret_name = "OMNIROUTE_URL"
  value       = var.omniroute_url
}

resource "github_actions_environment_secret" "omniroute_api_key" {
  count       = local.ai_workflows ? 1 : 0
  repository  = data.github_repository.this.name
  environment = github_repository_environment.ai_workflows[0].environment
  secret_name = "OMNIROUTE_API_KEY"
  value       = var.omniroute_api_key
}
