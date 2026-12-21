# One-time setup of the repository's infrastructure, applied by a person from a laptop with local state (see docs/development/cd.md).
# It creates what the `infra.yml` workflow needs in order to run, so the workflow must never apply it.
#
# It also holds the two things shared by every repository of the AWS and Cloudflare accounts: the GitHub OIDC provider (AWS allows one
# per account) and the R2 bucket of the OpenTofu state. The first repository creates them (`tofu apply`); every later one, or this
# one after losing its state, adopts what exists (`tofu apply -var adopt_account=true`). They are protected from destroy and from
# attribute drift, because a second repository's state also points at them.
terraform {
  required_version = ">= 1.8"

  # The key provider (passphrase) comes from TF_ENCRYPTION, never from the repository, so the state file can be committed.
  encryption {
    method "aes_gcm" "main" {
      keys = key_provider.pbkdf2.main
    }
    state {
      method   = method.aes_gcm.main
      enforced = true
    }
  }
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 5.0" }
    github = { source = "integrations/github", version = "~> 6.0" }

    cloudflare = { source = "cloudflare/cloudflare", version = "~> 5.0" }
    local      = { source = "hashicorp/local", version = "~> 2.5" }
  }
}

variable "region" {
  type    = string
  default = "us-east-2"
}

variable "github_owner" {
  type    = string
  default = "hyoretsu"
}

variable "github_repository" {
  type    = string
  default = "zaimu"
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

variable "stable_reviewer_ids" {
  type        = list(number)
  description = "GitHub user ids that approve `infra-production` runs."
}

variable "name_prefix" {
  type    = string
  default = "zaimu"
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = "zaimu", managed-by = "opentofu-bootstrap" }
  }
}

provider "github" {
  owner = var.github_owner
}

# Authenticates through CLOUDFLARE_API_TOKEN (needs R2 edit and Account API Tokens edit permissions).
provider "cloudflare" {}

data "aws_caller_identity" "current" {}

locals {
  repo         = "${var.github_owner}/${var.github_repository}"
  environments = ["infra-plan", "infra-staging", "infra-production"]
  account_id   = data.aws_caller_identity.current.account_id
  r2_endpoint  = "https://${var.cloudflare_account_id}.r2.cloudflarestorage.com"
}

# R2 derives its S3 credentials from an API token: access key id = token id, secret = sha256(token value).
resource "cloudflare_account_token" "state" {
  account_id = var.cloudflare_account_id
  name       = "${var.name_prefix}-tofu-state"
  policies = [{
    effect            = "allow"
    permission_groups = [for id in var.r2_permission_group_ids : { id = id }]
    resources = jsonencode({
      "com.cloudflare.api.account.${var.cloudflare_account_id}" = "*"
    })
  }]
}

locals {
  r2_access_key_id     = cloudflare_account_token.state.id
  r2_secret_access_key = sha256(cloudflare_account_token.state.value)
}

resource "github_actions_secret" "r2_access_key_id" {
  repository      = var.github_repository
  secret_name     = "R2_ACCESS_KEY_ID"
  value           = local.r2_access_key_id
}

resource "github_actions_secret" "r2_secret_access_key" {
  repository      = var.github_repository
  secret_name     = "R2_SECRET_ACCESS_KEY"
  value           = local.r2_secret_access_key
}

resource "local_sensitive_file" "r2_credentials" {
  filename        = "${path.module}/${var.credentials_file}"
  file_permission = "0600"
  content         = "R2_ACCESS_KEY_ID=${local.r2_access_key_id}\nR2_SECRET_ACCESS_KEY=${local.r2_secret_access_key}\n"
}

# Account-wide: one OIDC provider per AWS account and one state bucket per Cloudflare account, shared by every repository.
import {
  for_each = var.adopt_account ? toset(["github"]) : toset([])
  to       = aws_iam_openid_connect_provider.github
  id       = "arn:aws:iam::${local.account_id}:oidc-provider/token.actions.githubusercontent.com"
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]

  lifecycle {
    prevent_destroy = true
    # Tags belong to whichever repository created it, and the default tags above must not rewrite a shared object.
    ignore_changes = [tags, tags_all]
  }
}

import {
  for_each = var.adopt_account ? toset(["state"]) : toset([])
  to       = cloudflare_r2_bucket.state
  id       = "${var.cloudflare_account_id}/${var.state_bucket}/default"
}

resource "cloudflare_r2_bucket" "state" {
  account_id = var.cloudflare_account_id
  name       = var.state_bucket

  lifecycle {
    prevent_destroy = true
    # Changing any of these replaces the bucket, which would drop every repository's state.
    ignore_changes = [jurisdiction, location, storage_class]
  }
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [for env in local.environments : "repo:${local.repo}:environment:${env}"]
    }
  }
}

resource "aws_iam_role" "infra" {
  name               = "${var.name_prefix}-infra"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

# Least privilege: only the services and `zaimu-*` names that modules/webhook-edge manages.
data "aws_iam_policy_document" "infra" {
  statement {
    actions   = ["sqs:*"]
    resources = ["arn:aws:sqs:*:${local.account_id}:${var.name_prefix}-*"]
  }
  statement {
    actions   = ["lambda:*"]
    resources = ["arn:aws:lambda:*:${local.account_id}:function:${var.name_prefix}-*"]
  }
  statement {
    actions = [
      "iam:CreateRole", "iam:DeleteRole", "iam:GetRole", "iam:UpdateRole", "iam:TagRole", "iam:UntagRole",
      "iam:PassRole", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:ListInstanceProfilesForRole",
      "iam:PutRolePolicy", "iam:GetRolePolicy", "iam:DeleteRolePolicy",
      "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:UpdateAssumeRolePolicy",
    ]
    resources = ["arn:aws:iam::${local.account_id}:role/${var.name_prefix}-*-webhooks"]
  }
  statement {
    actions = [
      "iam:CreatePolicy", "iam:DeletePolicy", "iam:GetPolicy", "iam:GetPolicyVersion", "iam:ListPolicyVersions",
      "iam:CreatePolicyVersion", "iam:DeletePolicyVersion", "iam:TagPolicy", "iam:UntagPolicy",
    ]
    resources = ["arn:aws:iam::${local.account_id}:policy/${var.name_prefix}-*"]
  }
  statement {
    actions   = ["logs:*"]
    resources = ["arn:aws:logs:*:${local.account_id}:log-group:/aws/lambda/${var.name_prefix}-*"]
  }
  statement {
    actions   = ["logs:DescribeLogGroups", "logs:ListTagsForResource", "logs:ListTagsLogGroup"]
    resources = ["*"]
  }
  statement {
    actions   = ["cloudwatch:*Alarm*", "cloudwatch:ListTagsForResource", "cloudwatch:TagResource", "cloudwatch:UntagResource"]
    resources = ["arn:aws:cloudwatch:*:${local.account_id}:alarm:${var.name_prefix}-*"]
  }
}

resource "aws_iam_role_policy" "infra" {
  name   = "infra"
  role   = aws_iam_role.infra.id
  policy = data.aws_iam_policy_document.infra.json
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
  to   = github_repository_environment.production
}

resource "github_repository_environment" "staging" {
  repository  = data.github_repository.this.name
  environment = "infra-staging"
}

resource "github_repository_environment" "production" {
  repository  = data.github_repository.this.name
  environment = "infra-production"
  reviewers {
    users = var.stable_reviewer_ids
  }
}

# Anyone who can change `.sops.yaml`, `*.enc.*`, workflows or infra reaches the secrets, so those paths need the Code Owners'
# review (.github/CODEOWNERS). Repository admins (the maintainer) and the GitHub Actions app (the release job pushes the version
# commit and tag) bypass the pull request requirement; everyone else goes through a reviewed pull request.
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

  bypass_actors {
    actor_id    = 15368 # the GitHub Actions app
    actor_type  = "Integration"
    bypass_mode = "always"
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
    AWS_REGION        = var.region
    INFRA_ROLE_ARN    = aws_iam_role.infra.arn
    R2_ENDPOINT       = local.r2_endpoint
    TOFU_STATE_BUCKET = var.state_bucket
  }
}

resource "github_actions_variable" "this" {
  for_each      = local.actions_variables
  repository    = data.github_repository.this.name
  variable_name = each.key
  value         = each.value
}

output "role_arn" {
  value = aws_iam_role.infra.arn
}
