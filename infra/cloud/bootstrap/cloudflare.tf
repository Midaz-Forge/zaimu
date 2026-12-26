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

resource "local_sensitive_file" "r2_credentials" {
  filename        = "${path.module}/${var.credentials_file}"
  file_permission = "0600"
  content         = "R2_ACCESS_KEY_ID=${local.r2_access_key_id}\nR2_SECRET_ACCESS_KEY=${local.r2_secret_access_key}\n"
}

# The token CI (infra.yml) uses for the Cloudflare provider of the environments: the webhook domain is a Worker plus its custom
# domain (DNS record and certificate). Scoped to Workers scripts of the account and to this zone only.
data "cloudflare_account_api_token_permission_groups_list" "workers_scripts_write" {
  account_id = var.cloudflare_account_id
  name       = "Workers Scripts Write"
}

data "cloudflare_account_api_token_permission_groups_list" "zone_read" {
  account_id = var.cloudflare_account_id
  name       = "Zone Read"
}

data "cloudflare_account_api_token_permission_groups_list" "dns_write" {
  account_id = var.cloudflare_account_id
  name       = "DNS Write"
}

data "cloudflare_account_api_token_permission_groups_list" "workers_routes_write" {
  account_id = var.cloudflare_account_id
  name       = "Workers Routes Write"
}

resource "cloudflare_account_token" "ci" {
  account_id = var.cloudflare_account_id
  name       = "${var.name_prefix}-ci"
  policies = [
    {
      effect = "allow"
      permission_groups = [
        { id = data.cloudflare_account_api_token_permission_groups_list.workers_scripts_write.result[0].id },
      ]
      resources = jsonencode({
        "com.cloudflare.api.account.${var.cloudflare_account_id}" = "*"
      })
    },
    {
      effect = "allow"
      permission_groups = [
        { id = data.cloudflare_account_api_token_permission_groups_list.zone_read.result[0].id },
        { id = data.cloudflare_account_api_token_permission_groups_list.dns_write.result[0].id },
        { id = data.cloudflare_account_api_token_permission_groups_list.workers_routes_write.result[0].id },
      ]
      resources = jsonencode({
        "com.cloudflare.api.account.zone.${data.cloudflare_zone.this.zone_id}" = "*"
      })
    },
  ]
}

# Public files: backend uploads (S3_PREFIX is an optional folder) and the Tauri updater payloads under
# `updates/<variant>/[nightly/]...` (.github/scripts/publish-updater-cdn.py). Served through the R2 custom domain
# cdn.<base_domain>, whose DNS record Cloudflare creates itself.
resource "cloudflare_r2_bucket" "files" {
  account_id = var.cloudflare_account_id
  name       = var.name_prefix

  lifecycle {
    prevent_destroy = true
    # Changing any of these replaces the bucket, which would drop every public file.
    ignore_changes = [jurisdiction, location, storage_class]
  }
}

resource "cloudflare_r2_custom_domain" "files" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.files.name
  domain      = local.cdn_domain
  enabled     = true
  zone_id     = data.cloudflare_zone.this.zone_id
}

# R2 lifecycle conditions only match key prefixes, so "keys under updates/ containing /nightly/" is one rule per variant
# (`updates/[<variant>/]nightly/`). A variant missing from `updater_variants` keeps its nightly payloads forever.
resource "cloudflare_r2_bucket_lifecycle" "files" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.files.name
  rules = [for variant in var.updater_variants : {
    id      = variant != "" ? "expire-nightly-${variant}" : "expire-nightly"
    enabled = true
    conditions = {
      prefix = "${local.files_prefix}updates/${variant != "" ? "${variant}/" : ""}nightly/"
    }
    delete_objects_transition = {
      condition = {
        type    = "Age"
        max_age = var.nightly_retention_days * 86400
      }
    }
  }]
}

# Read and write on this bucket only: used by the backend (uploads) and by apps.yml (updater mirror).
data "cloudflare_account_api_token_permission_groups_list" "bucket_read" {
  account_id = var.cloudflare_account_id
  name       = "Workers R2 Storage Bucket Item Read"
}

data "cloudflare_account_api_token_permission_groups_list" "bucket_write" {
  account_id = var.cloudflare_account_id
  name       = "Workers R2 Storage Bucket Item Write"
}

resource "cloudflare_account_token" "files" {
  account_id = var.cloudflare_account_id
  name       = "${var.name_prefix}-files"
  policies = [{
    effect = "allow"
    permission_groups = [
      { id = data.cloudflare_account_api_token_permission_groups_list.bucket_read.result[0].id },
      { id = data.cloudflare_account_api_token_permission_groups_list.bucket_write.result[0].id },
    ]
    resources = jsonencode({
      "com.cloudflare.edge.r2.bucket.${var.cloudflare_account_id}_default_${cloudflare_r2_bucket.files.name}" = "*"
    })
  }]
}

locals {
  files_access_key_id     = cloudflare_account_token.files.id
  files_secret_access_key = sha256(cloudflare_account_token.files.value)
}

# For the backend's secret files (kubernetes secret.enc.yaml / compose production.enc.env, through sops).
resource "local_sensitive_file" "files_env" {
  filename        = "${path.module}/${var.files_env_file}"
  file_permission = "0600"
  content = join("\n", [
    "S3_BUCKET=${cloudflare_r2_bucket.files.name}",
    "S3_ENDPOINT=${local.r2_endpoint}",
    "S3_ACCESS_KEY_ID=${local.files_access_key_id}",
    "S3_SECRET_ACCESS_KEY=${local.files_secret_access_key}",
    "S3_PUBLIC_URL=https://${local.cdn_domain}",
    "",
  ])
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
