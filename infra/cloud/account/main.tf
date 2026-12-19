# Once per AWS account and Cloudflare account, shared by every project (apply it by hand, before any `../project`).
# Holds what cannot exist twice: the GitHub OIDC provider (one per AWS account) and the R2 bucket for OpenTofu state
# (each project keeps its own `key` inside it). Re-applying with the same state only syncs; with the state lost it
# fails on the resources that already exist (see docs/development/cd.md to import them).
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
    aws        = { source = "hashicorp/aws", version = "~> 5.0" }
    cloudflare = { source = "cloudflare/cloudflare", version = "~> 5.0" }
  }
}

variable "region" {
  type    = string
  default = "us-east-2"
}

variable "state_bucket" {
  type        = string
  description = "Name of the R2 bucket that holds the OpenTofu state of every project."
  default     = "tofu"
}

variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account id."
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { managed-by = "opentofu-account" }
  }
}

# Authenticates through CLOUDFLARE_API_TOKEN (needs R2 edit permission).
provider "cloudflare" {}

resource "cloudflare_r2_bucket" "state" {
  account_id = var.cloudflare_account_id
  name       = var.state_bucket
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

output "oidc_provider_arn" {
  value = aws_iam_openid_connect_provider.github.arn
}
