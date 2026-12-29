# CORS of the public files bucket: browsers refuse fonts (and any fetch) from cdn.<base_domain> unless the app's origin is allowed.
# The origins are the VITE_APP_URL of every .github/vars/<environment>.env plus `cdn_allowed_origins`.

variable "cdn_allowed_origins" {
  type        = list(string)
  description = "Extra web origins (scheme and host, no path) that may load files from the CDN, besides each environment's VITE_APP_URL. For apps served on several domains."
  default     = []

  validation {
    condition     = alltrue([for origin in var.cdn_allowed_origins : can(regex("^https?://[^/\\s]+$", origin))])
    error_message = "Each origin must be scheme://host[:port], without a path or trailing slash."
  }
}

locals {
  vars_dir = "${path.module}/../../../.github/vars"
  cdn_allowed_origins = sort(distinct(concat(
    var.cdn_allowed_origins,
    flatten([
      for name in fileset(local.vars_dir, "*.env") :
      regexall("(?m)^VITE_APP_URL=[\"']?(https?://[^/\\s\"']+)", file("${local.vars_dir}/${name}"))
    ]),
  )))
}

# Replaces the bucket's whole CORS policy. Without a known origin there is nothing to allow, so no policy is created.
resource "cloudflare_r2_bucket_cors" "files" {
  count = length(local.cdn_allowed_origins) > 0 ? 1 : 0

  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.files.name
  rules = [{
    allowed = {
      headers = ["*"]
      methods = ["GET", "HEAD"]
      origins = local.cdn_allowed_origins
    }
    max_age_seconds = 86400
  }]
}
