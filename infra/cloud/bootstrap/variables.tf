variable "region" {
  type    = string
  default = "us-east-2"
}

variable "github_owner" {
  type        = string
  description = "Owner of the GitHub repository. scripts/bootstrap.ts fills TF_VAR_github_owner from the `origin` remote."
}

variable "github_repository" {
  type        = string
  description = "Name of the GitHub repository. scripts/bootstrap.ts fills TF_VAR_github_repository from the `origin` remote."
}

variable "state_bucket" {
  type        = string
  description = "Name of the R2 bucket that holds the OpenTofu state of every repository."
  default     = "tofu"
}

variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account id; also forms the R2 endpoint."
}

variable "r2_permission_group_ids" {
  type        = list(string)
  description = "Cloudflare permission groups for the state token (default: Workers R2 Storage Write and Read)."
  default     = ["bf7481a1826f439697cb59a20b22293e", "b4992e1108244f5d8bfbd5744320c2e1"]
}

variable "adopt_account" {
  type        = bool
  description = "Import the account-wide OIDC provider and state bucket instead of creating them. Use it when they already exist (another repository created them, or this state was lost). The default creates them."
  default     = false
}

variable "credentials_file" {
  type        = string
  description = "Where the R2 S3 credentials are also written, so they can be recovered. Must be gitignored."
  default     = "../../../tmp/r2-credentials.env"
}

variable "protect_default_branch" {
  type        = bool
  description = "Create the ruleset that requires an approving review (Code Owners included, see .github/CODEOWNERS) on the default branch. Needs the GitHub token's Administration permission and a plan that supports rulesets on this repository."
  default     = true
}

variable "release_app_id" {
  type        = number
  description = "Numeric id of the GitHub App (installed on this repository with Contents: write) whose token the stable release job uses to push to the protected default branch; it becomes a ruleset bypass actor. `bun run infra:bootstrap apps` creates the app and stores this value (docs/development/cd.md). Null leaves the release job without a bypass."
  default     = null
}

variable "release_app_private_key" {
  type        = string
  description = "Private key (PEM, base64) of that app; with the id it becomes the Actions secrets RELEASE_APP_ID and RELEASE_APP_PRIVATE_KEY. Null leaves those secrets unmanaged."
  default     = null
  sensitive   = true
}

variable "split_tests_app_id" {
  type        = string
  description = "Id of the GitHub App that opens the pull requests of split-slow-tests.yml. Stored by `bun run infra:bootstrap apps`; never a ruleset bypass actor."
  default     = null
}

variable "split_tests_app_private_key" {
  type        = string
  description = "Private key (PEM, base64) of that app."
  default     = null
  sensitive   = true
}

variable "omniroute_url" {
  type        = string
  description = "HTTPS address of the OmniRoute gateway, without /v1 (what Claude Code takes as ANTHROPIC_BASE_URL)."
  default     = null
  sensitive   = true
}

variable "omniroute_api_key" {
  type        = string
  description = "OmniRoute key used only by split-slow-tests.yml. Create a separate, limited one."
  default     = null
  sensitive   = true
}

variable "split_tests_model" {
  type        = string
  description = "Model that splits slow test files, as OmniRoute names it."
  default     = "claude-opus-5-6"
}

variable "split_tests_effort" {
  type        = string
  description = "Reasoning effort of that model."
  default     = "low"
  validation {
    condition     = contains(["low", "medium", "high", "xhigh", "max"], var.split_tests_effort)
    error_message = "Use low, medium, high, xhigh or max."
  }
}

variable "prod_reviewer_ids" {
  type        = list(number)
  description = "GitHub user ids that approve `infra-prod` runs."
}

variable "name_prefix" {
  type        = string
  description = "Project name: prefix of every AWS resource and the name of the public files bucket. scripts/bootstrap.ts fills TF_VAR_name_prefix with the repository name unless it is already set."
}

variable "base_domain" {
  type        = string
  description = "Cloudflare zone of the project (its domain, e.g. example.com; required, there is no sensible default). The public files are served from cdn.<base_domain>. Set TF_VAR_base_domain in infra/cloud/bootstrap.enc.env."
}

variable "updater_variants" {
  type        = list(string)
  description = "App variants (`updates/<variant>/...`) whose nightly updater payloads expire. `default` is what an app without branding variants publishes."
  default     = ["default"]
}

variable "nightly_retention_days" {
  type        = number
  description = "Days a nightly updater payload stays in the bucket."
  default     = 30
}

variable "s3_prefix" {
  type        = string
  description = "Optional folder inside the bucket (the S3_PREFIX of the backend and publish-updater-cdn.py); the lifecycle rules follow it. Empty means the bucket root."
  default     = ""
}

variable "files_env_file" {
  type        = string
  description = "Where the backend's S3 settings (credentials included) are written, to paste into its secret files. Must be gitignored."
  default     = "../../../tmp/infra/files.env"
}
