import { expect, test } from "bun:test";
import path from "node:path";

const root = path.resolve(import.meta.dir, "../..");
const scriptPath = path.join(root, ".github/scripts/export-ci-otel.py");

test("build_otlp_payloads produces traces, queue spans, and billable metrics", () => {
	const pyCode = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("export_ci_otel", ${JSON.stringify(scriptPath)})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

run = {
    "id": 12345,
    "run_attempt": 1,
    "run_number": 42,
    "workflow_id": 99,
    "name": "CI",
    "event": "push",
    "head_branch": "main",
    "head_sha": "abc123",
    "conclusion": "failure",
    "html_url": "https://github.com/hyoretsu/zaimu/actions/runs/12345",
    "created_at": "2026-01-01T00:00:00Z",
    "run_started_at": "2026-01-01T00:00:05Z",
    "updated_at": "2026-01-01T00:02:05Z",
}
jobs = [
    {
        "id": 7001,
        "name": "Build macOS",
        "conclusion": "failure",
        "labels": ["macos-latest"],
        "runner_name": "GitHub Actions 1",
        "created_at": "2026-01-01T00:00:05Z",
        "started_at": "2026-01-01T00:00:25Z",
        "completed_at": "2026-01-01T00:01:55Z",
        "steps": [
            {
                "name": "Checkout",
                "number": 1,
                "conclusion": "success",
                "started_at": "2026-01-01T00:00:25Z",
                "completed_at": "2026-01-01T00:00:35Z",
            },
            {
                "name": "Build",
                "number": 2,
                "conclusion": "failure",
                "started_at": "2026-01-01T00:00:35Z",
                "completed_at": "2026-01-01T00:01:55Z",
            },
        ],
    }
]
traces, metrics = mod.build_otlp_payloads("hyoretsu/zaimu", run, jobs)
print(json.dumps({"traces": traces, "metrics": metrics}))
`;

	const proc = Bun.spawnSync(["python3", "-c", pyCode], { stderr: "pipe", stdout: "pipe" });
	expect(proc.exitCode).toBe(0);

	const { traces, metrics } = JSON.parse(proc.stdout.toString());
	const spans = traces.resourceSpans[0].scopeSpans[0].spans;
	// 1 workflow + 1 job + 1 queue (>0.5s) + 2 steps = 5 spans
	expect(spans).toHaveLength(5);
	expect(spans[0].name).toBe("workflow: CI");
	expect(spans[0].status.code).toBe(2); // ERROR
	expect(spans.some((s: { name: string }) => s.name === "queue: Build macOS")).toBe(true);

	const metricList = metrics.resourceMetrics[0].scopeMetrics[0].metrics;
	// Projects share one Prometheus, so every sample names its repository.
	for (const metric of metricList)
		for (const point of metric.gauge.dataPoints)
			expect(point.attributes).toContainEqual({
				key: "repository",
				value: { stringValue: "hyoretsu/zaimu" },
			});
	const byName = Object.fromEntries(metricList.map((m: { name: string }) => [m.name, m]));
	expect(byName.ci_workflow_duration_seconds.gauge.dataPoints[0].asDouble).toBe(120);
	expect(byName.ci_workflow_run_status.gauge.dataPoints[0].asDouble).toBe(0);
	// A unit of "1" would make Prometheus rename the metric to ci_workflow_run_status_ratio.
	expect(byName.ci_workflow_run_status.unit).toBe("");
	expect(byName.ci_job_queue_seconds.gauge.dataPoints[0].asDouble).toBe(20);
	// 90s -> ceil(1.5) = 2 min * 10x macOS = 20 billable minutes
	expect(byName.ci_job_billable_minutes.gauge.dataPoints[0].asDouble).toBe(20);
	expect(byName.ci_step_duration_seconds.gauge.dataPoints).toHaveLength(2);
});

test("the telemetry workflow listens to workflows that exist", async () => {
	const directory = path.join(root, ".github/workflows");
	const read = async (file: string) =>
		Bun.YAML.parse(await Bun.file(path.join(directory, file)).text()) as {
			name: string;
			on: { workflow_run?: { workflows: string[] } };
		};
	const names = await Promise.all(
		[...new Bun.Glob("*.yml").scanSync(directory)].map(async file => (await read(file)).name),
	);
	const listened = (await read("ci-telemetry.yml")).on.workflow_run?.workflows ?? [];
	expect(listened).not.toBeEmpty();
	expect(listened.filter(name => !names.includes(name))).toEqual([]);
});
