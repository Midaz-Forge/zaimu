terraform {
  required_version = ">= 1.8"
  required_providers {
    aws        = { source = "hashicorp/aws", version = "~> 6.28" }
    cloudflare = { source = "cloudflare/cloudflare", version = "~> 5.0" }
  }
  # State lives in a Cloudflare R2 bucket (created by hand). Bucket, credentials and endpoint come from CI:
  # `-backend-config=bucket=...`, `access_key`/`secret_key` and AWS_ENDPOINT_URL_S3.
  backend "s3" {
    key                         = "zaimu/staging/webhook-edge.tfstate"
    region                      = "auto"
    use_path_style              = true
    use_lockfile                = true
    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_s3_checksum            = true
  }
}

variable "region" {
  type    = string
  default = "us-east-2"
}

variable "lambda_bundle" {
  type    = string
  default = "../../../../backend/out/lambda/webhooks/index.mjs"
}

variable "polp_webhook_secret" {
  type      = string
  sensitive = true
}

variable "base_domain" {
  type        = string
  description = "Cloudflare zone of the project; the webhook is served from staging-webhook.<base_domain>."
}

variable "alarm_topic_arns" {
  type        = list(string)
  default     = []
  description = "SNS topics the queue alarms notify (ALARM_TOPIC_ARNS of .github/vars/staging.env). With none, the alarms notify nobody."
}

variable "cloudflare_account_id" {
  type = string
}

# Authenticates through CLOUDFLARE_API_TOKEN (Workers Scripts edit and Zone/DNS edit, created by the bootstrap).
provider "cloudflare" {}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = "zaimu", environment = "staging", managed-by = "opentofu" }
  }
}

module "webhook_edge" {
  source           = "../../modules/webhook-edge"
  name_prefix      = "zaimu-staging"
  lambda_bundle    = var.lambda_bundle
  alarm_topic_arns = var.alarm_topic_arns
  secret_env       = { POLP_WEBHOOK_SECRET = var.polp_webhook_secret }
}

module "webhook_domain" {
  source                = "../../modules/webhook-domain"
  name                  = "zaimu-staging-webhooks"
  cloudflare_account_id = var.cloudflare_account_id
  base_domain           = var.base_domain
  hostname              = "staging-webhook.${var.base_domain}"
  function_url          = module.webhook_edge.function_url
}

output "function_url" { value = module.webhook_edge.function_url }
output "queue_url" { value = module.webhook_edge.queue_url }
output "consume_policy_arn" { value = module.webhook_edge.consume_policy_arn }
output "webhook_url" { value = "https://${module.webhook_domain.hostname}" }
output "region" { value = var.region }
output "worker_access_key_id" { value = module.webhook_edge.worker_access_key_id }
output "worker_secret_access_key" {
  value     = module.webhook_edge.worker_secret_access_key
  sensitive = true
}
