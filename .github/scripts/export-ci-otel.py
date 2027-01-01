#!/usr/bin/env python3
"""Export a completed GitHub Actions workflow run to OpenTelemetry (OTLP/HTTP JSON).

Emits:
  - Traces (/v1/traces): workflow -> job (-> queue) -> step spans for Tempo Gantt views.
  - Metrics (/v1/metrics): workflow/job/step durations, queue time, status, and billable minutes.

Environment variables:
  GITHUB_TOKEN                  GitHub token with actions:read
  GITHUB_REPOSITORY             owner/repo
  GITHUB_API_URL                optional, defaults to https://api.github.com
  RUN_ID                        workflow run ID to export
  RUN_ATTEMPT                   optional attempt number
  OTEL_EXPORTER_OTLP_ENDPOINT   base OTLP/HTTP URL (e.g. https://otlp.hyoretsu.com)
  OTEL_EXPORTER_OTLP_HEADERS    optional comma-separated key=value headers
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any


def parse_iso_ns(value: str | None) -> int | None:
    if not value:
        return None
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp() * 1_000_000_000)


def hex_id(seed: str, num_bytes: int) -> str:
    return hashlib.sha256(seed.encode("utf-8")).digest()[:num_bytes].hex()


def otlp_attr(key: str, value: Any) -> dict[str, Any]:
    if isinstance(value, bool):
        return {"key": key, "value": {"boolValue": value}}
    if isinstance(value, int):
        return {"key": key, "value": {"intValue": str(value)}}
    if isinstance(value, float):
        return {"key": key, "value": {"doubleValue": value}}
    return {"key": key, "value": {"stringValue": str(value)}}


def parse_headers(raw: str | None) -> dict[str, str]:
    headers: dict[str, str] = {}
    if not raw:
        return headers
    for part in raw.split(","):
        part = part.strip()
        if not part or "=" not in part:
            continue
        key, val = part.split("=", 1)
        key = key.strip()
        val = urllib.parse.unquote(val.strip())
        if key:
            headers[key] = val
    return headers


def runner_multiplier(labels: list[str] | None) -> float:
    lowered = [label.lower() for label in (labels or [])]
    if any("self-hosted" in label for label in lowered):
        return 0.0
    if any("macos" in label for label in lowered):
        return 10.0
    if any("windows" in label for label in lowered):
        return 2.0
    if any("ubuntu-slim" in label for label in lowered):
        return 0.333
    return 1.0


def runner_label(labels: list[str] | None) -> str:
    if not labels:
        return "unknown"
    return ",".join(labels)


def span_status(conclusion: str | None) -> dict[str, Any]:
    if conclusion in ("failure", "timed_out", "startup_failure"):
        return {"code": 2, "message": conclusion}
    if conclusion == "success":
        return {"code": 1}
    return {"code": 0}


def build_otlp_payloads(
    repo: str,
    run: dict[str, Any],
    jobs: list[dict[str, Any]],
) -> tuple[dict[str, Any], dict[str, Any]]:
    run_id = run["id"]
    run_attempt = run.get("run_attempt", 1)
    workflow_name = run.get("name") or "unknown"
    event = run.get("event") or "unknown"
    branch = run.get("head_branch") or "unknown"
    conclusion = run.get("conclusion") or run.get("status") or "unknown"

    trace_id = hex_id(f"{repo}:{run_id}:{run_attempt}", 16)
    root_span_id = hex_id(f"{repo}:{run_id}:{run_attempt}:workflow", 8)

    run_start_ns = parse_iso_ns(run.get("run_started_at")) or parse_iso_ns(run.get("created_at")) or 0
    run_end_ns = parse_iso_ns(run.get("updated_at")) or run_start_ns
    if run_end_ns < run_start_ns:
        run_end_ns = run_start_ns

    spans: list[dict[str, Any]] = []
    metric_points: dict[str, list[dict[str, Any]]] = {
        "ci_workflow_duration_seconds": [],
        "ci_workflow_run_status": [],
        "ci_job_duration_seconds": [],
        "ci_job_queue_seconds": [],
        "ci_job_billable_minutes": [],
        "ci_step_duration_seconds": [],
    }

    run_duration_s = max(0.0, (run_end_ns - run_start_ns) / 1_000_000_000)

    spans.append(
        {
            "traceId": trace_id,
            "spanId": root_span_id,
            "name": f"workflow: {workflow_name}",
            "kind": 1,
            "startTimeUnixNano": str(run_start_ns),
            "endTimeUnixNano": str(run_end_ns),
            "attributes": [
                otlp_attr("ci.workflow.name", workflow_name),
                otlp_attr("ci.workflow.id", run.get("workflow_id", 0)),
                otlp_attr("ci.run.id", run_id),
                otlp_attr("ci.run.number", run.get("run_number", 0)),
                otlp_attr("ci.run.attempt", run_attempt),
                otlp_attr("ci.event", event),
                otlp_attr("ci.branch", branch),
                otlp_attr("ci.conclusion", conclusion),
                otlp_attr("vcs.commit.sha", run.get("head_sha", "")),
                otlp_attr("ci.run.url", run.get("html_url", "")),
            ],
            "status": span_status(conclusion),
        }
    )

    wf_attrs = [
        otlp_attr("repository", repo),
        otlp_attr("workflow", workflow_name),
        otlp_attr("event", event),
        otlp_attr("branch", branch),
        otlp_attr("conclusion", conclusion),
    ]
    metric_points["ci_workflow_duration_seconds"].append(
        {
            "attributes": wf_attrs,
            "timeUnixNano": str(run_end_ns),
            "asDouble": round(run_duration_s, 3),
        }
    )
    metric_points["ci_workflow_run_status"].append(
        {
            "attributes": [
                otlp_attr("repository", repo),
                otlp_attr("workflow", workflow_name),
                otlp_attr("event", event),
                otlp_attr("branch", branch),
            ],
            "timeUnixNano": str(run_end_ns),
            "asDouble": 1.0 if conclusion == "success" else 0.0,
        }
    )

    for job in jobs:
        job_id = job["id"]
        job_name = job.get("name") or "unknown"
        job_conclusion = job.get("conclusion") or job.get("status") or "unknown"
        labels = job.get("labels") or []
        runner = runner_label(labels)
        multiplier = runner_multiplier(labels)

        created_ns = parse_iso_ns(job.get("created_at")) or run_start_ns
        started_ns = parse_iso_ns(job.get("started_at")) or created_ns
        completed_ns = parse_iso_ns(job.get("completed_at")) or started_ns
        if completed_ns < started_ns:
            completed_ns = started_ns

        queue_s = max(0.0, (started_ns - created_ns) / 1_000_000_000)
        job_duration_s = max(0.0, (completed_ns - started_ns) / 1_000_000_000)
        billable_minutes = (
            math.ceil(job_duration_s / 60.0) * multiplier if job_duration_s > 0 and job_conclusion != "skipped" else 0.0
        )

        job_span_id = hex_id(f"{repo}:{run_id}:{run_attempt}:job:{job_id}", 8)
        spans.append(
            {
                "traceId": trace_id,
                "spanId": job_span_id,
                "parentSpanId": root_span_id,
                "name": f"job: {job_name}",
                "kind": 1,
                "startTimeUnixNano": str(started_ns),
                "endTimeUnixNano": str(completed_ns),
                "attributes": [
                    otlp_attr("ci.workflow.name", workflow_name),
                    otlp_attr("ci.job.id", job_id),
                    otlp_attr("ci.job.name", job_name),
                    otlp_attr("ci.job.conclusion", job_conclusion),
                    otlp_attr("ci.runner.name", job.get("runner_name") or ""),
                    otlp_attr("ci.runner.labels", runner),
                    otlp_attr("ci.job.queue_seconds", round(queue_s, 3)),
                    otlp_attr("ci.job.billable_multiplier", multiplier),
                    otlp_attr("ci.job.billable_minutes", round(billable_minutes, 3)),
                ],
                "status": span_status(job_conclusion),
            }
        )

        if queue_s > 0.5:
            queue_span_id = hex_id(f"{repo}:{run_id}:{run_attempt}:job:{job_id}:queue", 8)
            spans.append(
                {
                    "traceId": trace_id,
                    "spanId": queue_span_id,
                    "parentSpanId": root_span_id,
                    "name": f"queue: {job_name}",
                    "kind": 1,
                    "startTimeUnixNano": str(created_ns),
                    "endTimeUnixNano": str(started_ns),
                    "attributes": [
                        otlp_attr("ci.workflow.name", workflow_name),
                        otlp_attr("ci.job.name", job_name),
                        otlp_attr("ci.runner.labels", runner),
                    ],
                    "status": {"code": 0},
                }
            )

        job_attrs = [
            otlp_attr("repository", repo),
            otlp_attr("workflow", workflow_name),
            otlp_attr("job", job_name),
            otlp_attr("runner", runner),
            otlp_attr("conclusion", job_conclusion),
        ]
        metric_points["ci_job_duration_seconds"].append(
            {
                "attributes": job_attrs,
                "timeUnixNano": str(completed_ns),
                "asDouble": round(job_duration_s, 3),
            }
        )
        metric_points["ci_job_queue_seconds"].append(
            {
                "attributes": [
                    otlp_attr("repository", repo),
                    otlp_attr("workflow", workflow_name),
                    otlp_attr("job", job_name),
                    otlp_attr("runner", runner),
                ],
                "timeUnixNano": str(completed_ns),
                "asDouble": round(queue_s, 3),
            }
        )
        metric_points["ci_job_billable_minutes"].append(
            {
                "attributes": job_attrs,
                "timeUnixNano": str(completed_ns),
                "asDouble": round(billable_minutes, 3),
            }
        )

        for step in job.get("steps") or []:
            step_name = step.get("name") or "unknown"
            step_number = step.get("number", 0)
            step_conclusion = step.get("conclusion") or step.get("status") or "unknown"
            step_start_ns = parse_iso_ns(step.get("started_at"))
            step_end_ns = parse_iso_ns(step.get("completed_at"))
            if step_start_ns is None or step_end_ns is None:
                continue
            if step_end_ns < step_start_ns:
                step_end_ns = step_start_ns

            step_duration_s = max(0.0, (step_end_ns - step_start_ns) / 1_000_000_000)
            step_span_id = hex_id(f"{repo}:{run_id}:{run_attempt}:job:{job_id}:step:{step_number}", 8)
            spans.append(
                {
                    "traceId": trace_id,
                    "spanId": step_span_id,
                    "parentSpanId": job_span_id,
                    "name": step_name,
                    "kind": 1,
                    "startTimeUnixNano": str(step_start_ns),
                    "endTimeUnixNano": str(step_end_ns),
                    "attributes": [
                        otlp_attr("ci.workflow.name", workflow_name),
                        otlp_attr("ci.job.name", job_name),
                        otlp_attr("ci.step.name", step_name),
                        otlp_attr("ci.step.number", step_number),
                        otlp_attr("ci.step.conclusion", step_conclusion),
                    ],
                    "status": span_status(step_conclusion),
                }
            )

            metric_points["ci_step_duration_seconds"].append(
                {
                    "attributes": [
                        otlp_attr("repository", repo),
                        otlp_attr("workflow", workflow_name),
                        otlp_attr("job", job_name),
                        otlp_attr("step", step_name),
                        otlp_attr("conclusion", step_conclusion),
                    ],
                    "timeUnixNano": str(step_end_ns),
                    "asDouble": round(step_duration_s, 3),
                }
            )

    resource = {
        "attributes": [
            otlp_attr("service.name", "github-actions"),
            otlp_attr("deployment.environment.name", "ci"),
            otlp_attr("vcs.repository.name", repo),
        ]
    }
    scope = {"name": "zaimu.ci.telemetry", "version": "1.0.0"}

    traces_payload = {
        "resourceSpans": [
            {
                "resource": resource,
                "scopeSpans": [{"scope": scope, "spans": spans}],
            }
        ]
    }

    metric_defs = [
        ("ci_workflow_duration_seconds", "Workflow run duration in seconds", "s"),
        # Prometheus appends a suffix for the unit, and "_ratio" for "1": the status carries none so its name stays as written.
        ("ci_workflow_run_status", "Workflow run status (1=success, 0=non-success)", ""),
        ("ci_job_duration_seconds", "Job execution duration in seconds", "s"),
        ("ci_job_queue_seconds", "Job queue wait time in seconds", "s"),
        ("ci_job_billable_minutes", "Estimated GitHub Actions billable minutes for the job", "min"),
        ("ci_step_duration_seconds", "Step execution duration in seconds", "s"),
    ]
    metrics_list = [
        {
            "name": name,
            "description": desc,
            "unit": unit,
            "gauge": {"dataPoints": metric_points[name]},
        }
        for name, desc, unit in metric_defs
        if metric_points[name]
    ]

    metrics_payload = {
        "resourceMetrics": [
            {
                "resource": resource,
                "scopeMetrics": [{"scope": scope, "metrics": metrics_list}],
            }
        ]
    }

    return traces_payload, metrics_payload


def github_get(url: str, token: str) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "zaimu-ci-telemetry",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_run_and_jobs(
    api_url: str,
    repo: str,
    run_id: str,
    token: str,
    attempt: str | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    base = api_url.rstrip("/")
    run_url = (
        f"{base}/repos/{repo}/actions/runs/{run_id}/attempts/{attempt}"
        if attempt
        else f"{base}/repos/{repo}/actions/runs/{run_id}"
    )
    run = github_get(run_url, token)

    jobs: list[dict[str, Any]] = []
    page = 1
    while True:
        jobs_url = (
            f"{base}/repos/{repo}/actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100&page={page}"
            if attempt
            else f"{base}/repos/{repo}/actions/runs/{run_id}/jobs?per_page=100&page={page}"
        )
        data = github_get(jobs_url, token)
        batch = data.get("jobs") or []
        jobs.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    return run, jobs


def post_otlp(endpoint: str, path: str, payload: dict[str, Any], extra_headers: dict[str, str]) -> None:
    url = f"{endpoint.rstrip('/')}{path}"
    body = json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json", **extra_headers}
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        if resp.status >= 300:
            raise RuntimeError(f"OTLP export to {url} failed with HTTP {resp.status}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Export a GitHub Actions workflow run to OTLP/HTTP")
    parser.add_argument("--dry-run", action="store_true", help="Print OTLP payloads instead of sending them")
    args = parser.parse_args()

    token = os.environ.get("GITHUB_TOKEN", "")
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    run_id = os.environ.get("RUN_ID", "")
    attempt = os.environ.get("RUN_ATTEMPT") or None
    api_url = os.environ.get("GITHUB_API_URL", "https://api.github.com")
    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "")
    headers = parse_headers(os.environ.get("OTEL_EXPORTER_OTLP_HEADERS"))

    if not token or not repo or not run_id:
        print("GITHUB_TOKEN, GITHUB_REPOSITORY and RUN_ID are required.", file=sys.stderr)
        return 1
    if not args.dry_run and not endpoint:
        print("OTEL_EXPORTER_OTLP_ENDPOINT is not set; skipping.", file=sys.stderr)
        return 0

    run, jobs = fetch_run_and_jobs(api_url, repo, run_id, token, attempt)
    traces_payload, metrics_payload = build_otlp_payloads(repo, run, jobs)

    if args.dry_run:
        print(json.dumps({"traces": traces_payload, "metrics": metrics_payload}, indent=2))
        return 0

    post_otlp(endpoint, "/v1/traces", traces_payload, headers)
    post_otlp(endpoint, "/v1/metrics", metrics_payload, headers)
    span_count = len(traces_payload["resourceSpans"][0]["scopeSpans"][0]["spans"])
    metric_count = len(metrics_payload["resourceMetrics"][0]["scopeMetrics"][0]["metrics"])
    print(f"Exported run {run_id} ({run.get('name')}): {span_count} spans, {metric_count} metric series.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
