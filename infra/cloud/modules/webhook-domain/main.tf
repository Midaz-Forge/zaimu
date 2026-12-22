terraform {
  required_version = ">= 1.8"
  required_providers {
    cloudflare = { source = "cloudflare/cloudflare", version = "~> 5.0" }
  }
}

data "cloudflare_zone" "this" {
  filter = { name = var.base_domain }
}

resource "cloudflare_workers_script" "proxy" {
  account_id         = var.cloudflare_account_id
  script_name        = var.name
  main_module        = "worker.mjs"
  content            = file("${path.module}/worker.mjs")
  compatibility_date = "2025-01-01"

  bindings = [{
    name = "FUNCTION_URL"
    type = "plain_text"
    text = var.function_url
  }]
}

# Creates the proxied DNS record and the certificate. Free certificates cover one subdomain level: keep `hostname` a direct
# child of `base_domain` (`staging-webhook.<domain>`, not `webhook.staging.<domain>`).
resource "cloudflare_workers_custom_domain" "proxy" {
  account_id = var.cloudflare_account_id
  zone_id    = data.cloudflare_zone.this.zone_id
  hostname   = var.hostname
  service    = cloudflare_workers_script.proxy.script_name
}
