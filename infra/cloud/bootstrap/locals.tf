locals {
  repo         = "${var.github_owner}/${var.github_repository}"
  environments = ["infra-plan", "infra-staging", "infra-prod"]
  account_id   = data.aws_caller_identity.current.account_id
  r2_endpoint  = "https://${var.cloudflare_account_id}.r2.cloudflarestorage.com"
  cdn_domain   = "cdn.${var.base_domain}"
  files_prefix = var.s3_prefix == "" ? "" : "${trim(var.s3_prefix, "/")}/"
}
