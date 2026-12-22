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
    tls        = { source = "hashicorp/tls", version = "~> 4.0" }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = var.name_prefix, managed-by = "opentofu-bootstrap" }
  }
}

provider "github" {
  owner = var.github_owner
}

# Authenticates through CLOUDFLARE_API_TOKEN (needs R2 edit, Zone read, DNS edit and Account API Tokens edit permissions).
provider "cloudflare" {}

data "aws_caller_identity" "current" {}

data "cloudflare_zone" "this" {
  filter = { name = var.base_domain }
}
