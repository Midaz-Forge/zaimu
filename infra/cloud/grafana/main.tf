# Grafana dashboards of observability/grafana/dashboards/*.json, applied by .github/workflows/grafana-dashboards.yml.
# The Grafana instance is shared and lives elsewhere: this module only manages the project's folder and dashboards.
#
# Authentication: GRAFANA_URL and GRAFANA_AUTH (the workflow maps the SOPS secret GRAFANA_TOKEN, a service account token with the
# Editor role, to GRAFANA_AUTH). State goes to the same R2 bucket as the environments.
terraform {
  required_version = ">= 1.8"
  required_providers {
    grafana = { source = "grafana/grafana", version = "~> 4.0" }
  }
  backend "s3" {
    key                         = "zaimu/grafana.tfstate"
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

variable "folder_title" {
  type    = string
  default = "Zaimu"
}

variable "folder_uid" {
  type        = string
  description = "Optional uid of the folder (GRAFANA_FOLDER_UID). Empty lets Grafana generate it. A folder that already exists with this uid must be imported first: `tofu import grafana_folder.this <uid>`."
  default     = ""
}

variable "dashboards_dir" {
  type    = string
  default = "../../../observability/grafana/dashboards"
}

provider "grafana" {}

resource "grafana_folder" "this" {
  title = var.folder_title
  uid   = var.folder_uid == "" ? null : var.folder_uid
}

locals {
  dashboards = fileset(var.dashboards_dir, "*.json")
}

# `overwrite` adopts a dashboard with the same uid that was pushed some other way (the former curl sync). A stored numeric `id`
# would be rejected, so it is dropped.
resource "grafana_dashboard" "this" {
  for_each = local.dashboards

  folder = grafana_folder.this.uid
  config_json = jsonencode({
    for key, value in jsondecode(file("${var.dashboards_dir}/${each.key}")) : key => value if key != "id"
  })
  overwrite = true
}
