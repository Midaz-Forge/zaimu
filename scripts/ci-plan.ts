#!/usr/bin/env bun
/**
 * Turns the affected packages (TASKS, from scripts/affected-packages.ts) into the CI matrices, written to GITHUB_OUTPUT.
 * Runs without installed dependencies: import only runtime modules and repository files.
 *
 * Environment: TASKS (JSON), TEST_DURATIONS (JSON, from scripts/test-durations.ts; optional), EVENT (GitHub event).
 */
import { appendFileSync } from "node:fs";
import { currentDurations } from "./testing/durations";
import { shardCount } from "./testing/shards";
import manifest from "./testing/test-manifest.json";

const { EVENT, GITHUB_OUTPUT, TASKS } = process.env;
if (!TASKS || !GITHUB_OUTPUT) throw new Error("TASKS and GITHUB_OUTPUT are required");
const tasks: Record<string, string[]> = JSON.parse(TASKS);
const durations = currentDurations();
const testFiles: Record<string, string[]> = manifest;

/** Unit tests share one process; only suites of the disposable runner can be split. */
function shards(name: string, category: string) {
	const count = category === "unit" ? 1 : shardCount(testFiles[`${name}:${category}`] ?? [], durations);
	return count === 1 ? [""] : Array.from({ length: count }, (_, index) => `${index + 1}/${count}`);
}

const matrix = ["unit", "integration", "e2e"].flatMap(category =>
	(tasks[`test:${category}`] ?? []).flatMap(name =>
		shards(name, category).map(shard => ({ category, package: name, shard })),
	),
);
const built = tasks.build ?? [];
const types = tasks["check-types"] ?? [];
// Outside pull requests the image builds compile these.
const imaged = ["backend", "frontend"];
const outputs = {
	build: EVENT === "pull_request" ? built : built.filter(name => !imaged.includes(name)),
	frontend: built.includes("frontend"),
	matrix,
	types,
};
appendFileSync(
	GITHUB_OUTPUT,
	Object.entries(outputs)
		.map(([key, value]) => `${key}=${JSON.stringify(value)}\n`)
		.join(""),
);
