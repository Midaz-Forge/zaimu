#!/usr/bin/env bun
/**
 * Test timings that balance the CI shards. Every nightly run that passes CI publishes them as the `test-durations` artifact
 * and the next runs start from it; scripts/testing/test-durations.json is only the fallback. Read-only on GitHub.
 * Runs without installed dependencies.
 *
 * Usage:
 *   bun scripts/test-durations.ts latest               print the newest timings (the fallback when unavailable)
 *   bun scripts/test-durations.ts merge <dir> <out>    add the timings measured in <dir>/*.json to TEST_DURATIONS
 *   bun scripts/test-durations.ts check <dir>          warn about the files measured in <dir>/*.json that should be split
 *   bun run test:durations                             refresh the committed fallback
 */
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Glob } from "bun";
import { currentDurations, mergeDurations } from "./testing/durations";
import { SLOW_FILE_SECONDS, slowFiles } from "./testing/shards";
import committed from "./testing/test-durations.json";

async function gh(...args: string[]) {
	const process = Bun.spawn(["gh", ...args], { stderr: "inherit", stdout: "pipe", timeout: 30_000 });
	const output = await new Response(process.stdout).text();
	if (await process.exited) throw new Error(`gh ${args[0]} ${args[1]} failed`);
	return output.trim();
}

/** Only artifacts of this repository's own `main`: a fork may also name its branch `main`. */
async function published() {
	const run = await gh(
		...["api", "repos/{owner}/{repo}/actions/artifacts?name=test-durations&per_page=100", "--jq"],
		`[.artifacts[] | select((.expired | not) and .workflow_run.head_branch == "main"
			and .workflow_run.head_repository_id == .workflow_run.repository_id)]
			| max_by(.created_at) | .workflow_run.id // empty`,
	);
	if (!run) throw new Error("No nightly run has published test timings yet");
	const directory = await mkdtemp(join(tmpdir(), "zaimu-durations-"));
	try {
		await gh("run", "download", run, "--name", "test-durations", "--dir", directory);
		return await Bun.file(join(directory, "test-durations.json")).json();
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
}

async function readMeasured(directory: string) {
	const files = await Array.fromAsync(new Glob("**/*.json").scan({ absolute: true, cwd: directory }));
	return Promise.all(files.map(file => Bun.file(file).json()));
}

const [command, ...args] = process.argv.slice(2);
if (command === "latest") {
	const newest = await published().catch(error => {
		console.error(`::notice::Using the committed test timings: ${error.message}`);
		return {};
	});
	console.log(JSON.stringify(mergeDurations(committed, newest)));
} else if (command === "merge" && args.length === 2) {
	const [directory, output] = args as [string, string];
	const measured = await readMeasured(directory);
	await Bun.write(output, JSON.stringify(mergeDurations(currentDurations(), ...measured)));
	console.log(`Merged the timings of ${measured.length} test jobs.`);
} else if (command === "check" && args.length === 1) {
	const measured = mergeDurations(...(await readMeasured(args[0]!)));
	// Never a failure: a busy runner also makes a file slow.
	for (const [file, seconds] of slowFiles(measured))
		console.log(
			`::warning file=${file},title=Slow test file::Took ${seconds}s, over the ${SLOW_FILE_SECONDS}s limit. Shards cannot split a file: divide it by subject (docs/testing.md).`,
		);
	if (process.env.GITHUB_STEP_SUMMARY) {
		const rows = slowFiles(measured, 0).slice(0, 5);
		const table = rows.map(([file, seconds]) => `| \`${file}\` | ${seconds}s |`);
		await appendFile(
			process.env.GITHUB_STEP_SUMMARY,
			["| Slowest test files | Time |", "| --- | --- |", ...table, "", ""].join("\n"),
		);
	}
} else if (command === "refresh") {
	const merged = mergeDurations(committed, await published());
	await Bun.write(
		join(import.meta.dir, "testing/test-durations.json"),
		`${JSON.stringify(merged, null, "\t")}\n`,
	);
	console.log(`Refreshed ${Object.keys(merged).length} timings.`);
} else
	throw new Error(
		"Usage: bun scripts/test-durations.ts <latest | merge <dir> <out> | check <dir> | refresh>",
	);
