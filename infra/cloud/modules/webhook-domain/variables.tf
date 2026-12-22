variable "name" {
  type        = string
  description = "Worker script name, e.g. zaimu-staging-webhooks."
}

variable "cloudflare_account_id" {
  type = string
}

variable "base_domain" {
  type        = string
  description = "Cloudflare zone that holds the hostname."
}

variable "hostname" {
  type        = string
  description = "Public hostname of the webhook, a direct child of base_domain."
}

variable "function_url" {
  type        = string
  description = "Lambda function URL the worker forwards to."
}
