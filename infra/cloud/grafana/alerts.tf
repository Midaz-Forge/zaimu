variable "enable_ci_alerts" {
  type        = bool
  description = "Manage CI/CD Grafana alert rules in the project folder."
  default     = true
}

variable "prometheus_datasource_uid" {
  type        = string
  description = "UID of the Prometheus data source used by CI/CD alert rules."
  default     = "prometheus"
}

variable "repository" {
  type        = string
  description = "Repository name the alert rules watch: every project exports to the same Prometheus."
  default     = "zaimu"
}

# Each run exports one sample, which Prometheus stops returning after 5 minutes: last_over_time keeps it long enough for `for`.
resource "grafana_rule_group" "ci_cd" {
  count = var.enable_ci_alerts ? 1 : 0

  name             = "CI/CD"
  folder_uid       = grafana_folder.this.uid
  interval_seconds = 300

  rule {
    name           = "CI Workflow Failure (main)"
    condition      = "C"
    for            = "5m"
    no_data_state  = "OK"
    exec_err_state = "OK"

    annotations = {
      summary     = "Workflow {{ $labels.workflow }} failed on main"
      description = "The latest completed run of {{ $labels.workflow }} on main did not succeed."
    }

    labels = {
      severity = "warning"
      domain   = "ci-cd"
    }

    data {
      ref_id         = "A"
      datasource_uid = var.prometheus_datasource_uid
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        expr          = "min by (workflow) (last_over_time(ci_workflow_run_status{repository=~\".*/${var.repository}\",branch=\"main\"}[15m]))"
        instant       = true
        intervalMs    = 1000
        maxDataPoints = 43200
        refId         = "A"
      })
    }

    data {
      ref_id         = "B"
      datasource_uid = "__expr__"
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        conditions = [{
          evaluator = { params = [], type = "gt" }
          operator  = { type = "and" }
          query     = { params = ["B"] }
          reducer   = { params = [], type = "last" }
          type      = "query"
        }]
        datasource = { type = "__expr__", uid = "__expr__" }
        expression = "A"
        reducer    = "last"
        refId      = "B"
        type       = "reduce"
      })
    }

    data {
      ref_id         = "C"
      datasource_uid = "__expr__"
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        conditions = [{
          evaluator = { params = [1], type = "lt" }
          operator  = { type = "and" }
          query     = { params = ["C"] }
          reducer   = { params = [], type = "last" }
          type      = "query"
        }]
        datasource = { type = "__expr__", uid = "__expr__" }
        expression = "B"
        refId      = "C"
        type       = "threshold"
      })
    }
  }

  rule {
    name           = "CI High Queue Time"
    condition      = "C"
    for            = "5m"
    no_data_state  = "OK"
    exec_err_state = "OK"

    annotations = {
      summary     = "Job {{ $labels.job }} queued over 5 minutes"
      description = "Workflow {{ $labels.workflow }} job {{ $labels.job }} on {{ $labels.runner }} waited more than 300s in queue."
    }

    labels = {
      severity = "warning"
      domain   = "ci-cd"
    }

    data {
      ref_id         = "A"
      datasource_uid = var.prometheus_datasource_uid
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        expr          = "max by (workflow, job, runner) (last_over_time(ci_job_queue_seconds{repository=~\".*/${var.repository}\"}[15m]))"
        instant       = true
        intervalMs    = 1000
        maxDataPoints = 43200
        refId         = "A"
      })
    }

    data {
      ref_id         = "B"
      datasource_uid = "__expr__"
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        conditions = [{
          evaluator = { params = [], type = "gt" }
          operator  = { type = "and" }
          query     = { params = ["B"] }
          reducer   = { params = [], type = "last" }
          type      = "query"
        }]
        datasource = { type = "__expr__", uid = "__expr__" }
        expression = "A"
        reducer    = "last"
        refId      = "B"
        type       = "reduce"
      })
    }

    data {
      ref_id         = "C"
      datasource_uid = "__expr__"
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        conditions = [{
          evaluator = { params = [300], type = "gt" }
          operator  = { type = "and" }
          query     = { params = ["C"] }
          reducer   = { params = [], type = "last" }
          type      = "query"
        }]
        datasource = { type = "__expr__", uid = "__expr__" }
        expression = "B"
        refId      = "C"
        type       = "threshold"
      })
    }
  }

  rule {
    name           = "CI Slow Workflow"
    condition      = "C"
    for            = "5m"
    no_data_state  = "OK"
    exec_err_state = "OK"

    annotations = {
      summary     = "CI workflow exceeded 20 minutes"
      description = "The CI workflow duration exceeded 1200s."
    }

    labels = {
      severity = "info"
      domain   = "ci-cd"
    }

    data {
      ref_id         = "A"
      datasource_uid = var.prometheus_datasource_uid
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        expr          = "max by (workflow) (last_over_time(ci_workflow_duration_seconds{repository=~\".*/${var.repository}\",workflow=\"CI\"}[15m]))"
        instant       = true
        intervalMs    = 1000
        maxDataPoints = 43200
        refId         = "A"
      })
    }

    data {
      ref_id         = "B"
      datasource_uid = "__expr__"
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        conditions = [{
          evaluator = { params = [], type = "gt" }
          operator  = { type = "and" }
          query     = { params = ["B"] }
          reducer   = { params = [], type = "last" }
          type      = "query"
        }]
        datasource = { type = "__expr__", uid = "__expr__" }
        expression = "A"
        reducer    = "last"
        refId      = "B"
        type       = "reduce"
      })
    }

    data {
      ref_id         = "C"
      datasource_uid = "__expr__"
      relative_time_range {
        from = 900
        to   = 0
      }
      model = jsonencode({
        conditions = [{
          evaluator = { params = [1200], type = "gt" }
          operator  = { type = "and" }
          query     = { params = ["C"] }
          reducer   = { params = [], type = "last" }
          type      = "query"
        }]
        datasource = { type = "__expr__", uid = "__expr__" }
        expression = "B"
        refId      = "C"
        type       = "threshold"
      })
    }
  }
}
