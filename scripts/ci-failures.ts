#!/usr/bin/env bun
/**
 * Reports the failed jobs of the current GitHub Actions run (.github/workflows/report-failures.yml).
 *
 *   bun scripts/ci-failures.ts <out>   write failures.json and report.md to <out>, and the report to the run summary
 *
 * Environment: GH_TOKEN, plus GITHUB_REPOSITORY, GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT, which Actions sets.
 * Runs without installed dependencies: import only runtime modules and repository files.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	commandsOf,
	excerpt,
	failedJobs,
	failedStep,
	type Failure,
	type Job,
	report,
	stepLines,
} from "./testing/ci-failures";

const [out] = process.argv.slice(2);
const {
	GH_TOKEN,
	GITHUB_API_URL = "https://api.github.com",
	GITHUB_REPOSITORY,
	GITHUB_RUN_ATTEMPT = "1",
	GITHUB_RUN_ID,
	GITHUB_STEP_SUMMARY,
} = process.env;
if (!out || !GH_TOKEN || !GITHUB_REPOSITORY || !GITHUB_RUN_ID)
	throw new Error(
		"Usage: bun scripts/ci-failures.ts <out>, with GH_TOKEN, GITHUB_REPOSITORY and GITHUB_RUN_ID",
	);

async function get(path: string) {
	const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/${path}`, {
		headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${GH_TOKEN}` },
		signal: AbortSignal.timeout(60_000),
	});
	if (!response.ok) throw new Error(`GET ${path} failed (${response.status})`);
	return response;
}

const jobs: Job[] = [];
for (let page = 1; ; page++) {
	const batch = (await (
		await get(`runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT}/jobs?per_page=100&page=${page}`)
	).json()) as { jobs: Job[] };
	jobs.push(...batch.jobs);
	if (batch.jobs.length < 100) break;
}

const failures: Failure[] = await Promise.all(
	failedJobs(jobs).map(async job => {
		const step = failedStep(job);
		// A missing log must not hide the other failures.
		const text = await get(`jobs/${job.id}/logs`).then(
			async response => excerpt(stepLines(await response.text(), step)),
			error => `The log is not available: ${error}`,
		);
		return {
			commands: commandsOf(job.name, step?.name ?? ""),
			excerpt: text,
			job: job.name,
			step: step?.name ?? "unknown",
			url: job.html_url,
		};
	}),
);

const target = resolve(out);
mkdirSync(target, { recursive: true });
const markdown = report(failures);
await Promise.all([
	Bun.write(
		join(target, "failures.json"),
		JSON.stringify({ attempt: Number(GITHUB_RUN_ATTEMPT), failures }, null, "\t"),
	),
	Bun.write(join(target, "report.md"), markdown),
]);
// GitHub drops a summary over 1 MiB.
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, markdown.slice(0, 900_000));
console.log(`${failures.length} failed jobs:\n${failures.map(({ job }) => `- ${job}`).join("\n")}`);
