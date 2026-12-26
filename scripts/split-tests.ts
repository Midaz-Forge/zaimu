#!/usr/bin/env bun
/**
 * Splits a slow test file with Claude Code; .github/workflows/split-slow-tests.yml runs the three commands in separate jobs.
 *
 *   bun scripts/split-tests.ts find               pick the file to split (GITHUB_OUTPUT `file` and `branch`; empty when there is none)
 *   bun scripts/split-tests.ts run <file> <out>   split it, check the result and write the patch and the PR body to <out>
 *   bun scripts/split-tests.ts apply <file> <out> check that patch again on a clean checkout and stage it
 *
 * `run` needs `claude` and its credentials (ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN), SPLIT_TESTS_MODEL and SPLIT_TESTS_EFFORT.
 * The model only gets file tools, never a shell, and its credentials are not passed to the tests.
 */
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
	applyPatch,
	askClaude,
	baseText,
	changes,
	execute,
	must,
	patchPaths,
	root,
	withoutCredentials,
} from "./testing/agent-patch";
import { type Durations, MANIFEST_PATH, mergeDurations } from "./testing/durations";
import { downloadDurations, durationRuns, gh } from "./testing/published-durations";
import { confirmedSlowFiles, SLOW_FILE_SECONDS } from "./testing/shards";
import type { Manifest } from "./testing/split-check";

const WORKFLOW = "split-slow-tests.yml";
/** Nightly runs whose timings are searched for a second measurement. */
const HISTORY = 10;
/** After a failed attempt nothing is tried again for this long, so an impossible split does not spend every night. */
const RETRY_DAYS = 7;

const branchOf = (file: string) => `split-tests/${basename(file).replace(/[^A-Za-z0-9-]+/g, "-")}`;

async function suiteOf(file: string) {
	const manifest: Manifest = JSON.parse(await baseText(MANIFEST_PATH));
	const suite = Object.keys(manifest).find(key => manifest[key]!.includes(file));
	const [target, category] = suite?.split(":") ?? [];
	if (!target || !category || !["integration", "e2e"].includes(category))
		throw new Error(`${file} is not a classified integration or E2E test file`);
	return { category, target };
}

async function candidate() {
	const [newest, ...older] = await durationRuns(HISTORY);
	if (!newest) return console.log("No nightly run has published test timings yet.");
	const latest = mergeDurations(await downloadDurations(newest));
	if (!Object.values(latest).some(seconds => seconds > SLOW_FILE_SECONDS))
		return console.log(`Every test file is within ${SLOW_FILE_SECONDS}s.`);
	const history = [
		latest,
		...(await Promise.all(older.map(downloadDurations))).map(d => mergeDurations(d)),
	];
	const slow = confirmedSlowFiles(history);
	if (!slow.length) return console.log("No file was slow in two measurements.");

	const since = new Date(Date.now() - RETRY_DAYS * 86_400_000).toISOString().slice(0, 10);
	const failures = await gh(
		...["run", "list", "--workflow", WORKFLOW, "--status", "failure", "--created", `>=${since}`],
		...["--json", "databaseId", "--jq", "length"],
	);
	if (failures !== "0")
		return console.log(
			`An attempt failed in the last ${RETRY_DAYS} days; dispatch the workflow to retry.`,
		);
	for (const file of slow) {
		const states = await gh(
			...["pr", "list", "--head", branchOf(file), "--state", "all", "--json", "state"],
			...["--jq", ".[].state"],
		);
		// Open: waiting for review. Closed without merging: someone decided against it.
		if (!/OPEN|CLOSED/.test(states)) return file;
		console.log(`${file}: already has a pull request.`);
	}
}

async function structuralProblems(original: string) {
	const changed = await changes();
	const files = [original, ...changed.map(({ path }) => path).filter(path => path !== original)].filter(
		path => dirname(path) === dirname(original) && existsSync(join(root, path)),
	);
	const [baseManifest, baseSource, ...sources] = await Promise.all([
		baseText(MANIFEST_PATH),
		baseText(original),
		...files.map(path => Bun.file(join(root, path)).text()),
	]);
	let manifest: Manifest;
	try {
		manifest = await Bun.file(join(root, MANIFEST_PATH)).json();
	} catch (error) {
		return { files, problems: [`${MANIFEST_PATH} is not valid JSON: ${error}`] };
	}
	// Loaded here because it needs the TypeScript package, and `find` runs without installed dependencies.
	const { splitProblems } = await import("./testing/split-check");
	const problems = splitProblems({
		after: Object.fromEntries(files.map((path, index) => [path, sources[index]!])),
		baseManifest: JSON.parse(baseManifest),
		baseSource,
		changes: changed,
		manifest,
		original,
	});
	return { files, problems };
}

async function runTests(original: string, files: string[], timings?: string) {
	const { category, target } = await suiteOf(original);
	return execute(
		["bun", "scripts/test-runner.ts", target, category, ...files.map(path => `--file=${path}`)],
		{ ...withoutCredentials(), TEST_DURATIONS_OUT: timings },
	);
}

/** Structure first (cheap and exact), then types and the tests themselves. */
async function verify(original: string): Promise<{ problems: string[]; timings: Durations }> {
	const { files, problems } = await structuralProblems(original);
	if (problems.length) return { problems, timings: {} };
	await must("bun", "fmt", ...files, MANIFEST_PATH);

	const { target } = await suiteOf(original);
	const directory = await mkdtemp(join(tmpdir(), "zaimu-split-"));
	try {
		const timings = join(directory, "timings.json");
		const tests = files.filter(path => path.endsWith(".test.ts"));
		const [types, run] = await Promise.all([
			execute(["bunx", "turbo", "run", "check-types", `--filter=${target}`], withoutCredentials()),
			runTests(original, tests, timings),
		]);
		const failed = [types, run].filter(({ code }) => code);
		return {
			problems: failed.map(({ output }) => output.split("\n").slice(-150).join("\n")),
			timings: failed.length ? {} : await Bun.file(timings).json(),
		};
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
}

const claude = (prompt: string, ...extra: string[]) =>
	askClaude(
		prompt,
		{ effort: process.env.SPLIT_TESTS_EFFORT, model: process.env.SPLIT_TESTS_MODEL },
		...extra,
	);

async function run(file: string, out: string) {
	await suiteOf(file);
	if ((await changes()).length) throw new Error("run needs a clean checkout");
	// Before spending on the model: a failure here is the environment's or the test's, never the split's.
	const baseline = await runTests(file, [file]);
	if (baseline.code) throw new Error(`The tests already fail without a split:\n${baseline.output}`);
	await claude(`Split the test file ${file} by subject into two or more test files, because it takes too long to run as one.

Rules, all of them checked by a script afterwards:
- Every test() moves with its code exactly as it is: no edits, additions, removals, skips or renames.
- Create the new files in ${dirname(file)}, named after their subject with the same suffix as the original. Keep one of the subjects in the original file, under its current name.
- Tests that depend on each other's state or order stay together, in the same order.
- Balance the files by how long the tests probably take, not by their count.
- Each file has only the imports, helpers and setup it uses. Put helpers that several files need in one new non-test .ts file in the same folder instead of repeating them.
- In ${MANIFEST_PATH}, list the new test files next to the original, in the same suite. Change no other file.

You cannot run commands; the script formats, type-checks and runs the tests.`);
	let result = await verify(file);
	if (result.problems.length) {
		console.log(`First attempt rejected:\n${result.problems.join("\n")}`);
		await claude(
			`The check rejected the split. Fix it under the same rules:\n\n${result.problems.join("\n\n")}`,
			"--continue",
		);
		result = await verify(file);
	}
	if (result.problems.length) throw new Error(`Split rejected:\n${result.problems.join("\n")}`);

	const target = resolve(out);
	mkdirSync(target, { recursive: true });
	await must("git", "add", "--", MANIFEST_PATH, dirname(file));
	await Bun.write(join(target, "split.patch"), await must("git", "diff", "--cached", "--binary", "HEAD"));
	const rows = Object.entries(result.timings).map(([path, seconds]) => `| \`${path}\` | ${seconds}s |`);
	await Bun.write(
		join(target, "body.md"),
		`Claude Code split \`${file}\` by subject, so CI can spread its tests across shards (limit: ${SLOW_FILE_SECONDS}s per file).

A script checked that every test has exactly the same code as before, that only test files and the manifest changed, and that the tests pass. Still worth a look: setup and helpers moved between files, and whether the subjects make sense.

| Test file | Time |
| --- | --- |
${rows.join("\n")}
`,
	);
}

/** Runs with write credentials nearby: the patch is data until its paths and content are checked, and nothing in it is executed. */
async function apply(file: string, out: string) {
	await suiteOf(file);
	const patch = resolve(out, "split.patch");
	const outside = (await patchPaths(patch)).filter(
		path => path !== MANIFEST_PATH && dirname(path) !== dirname(file),
	);
	if (outside.length) throw new Error(`The patch touches other files: ${outside.join(", ")}`);
	await applyPatch(patch);
	const { problems } = await structuralProblems(file);
	if (problems.length) throw new Error(`Split rejected:\n${problems.join("\n")}`);
}

const [command, file, out] = process.argv.slice(2);
if (command === "find") {
	const requested = process.env.REQUESTED_FILE;
	if (requested) await suiteOf(requested);
	const found = requested || (await candidate()) || "";
	console.log(found ? `Splitting ${found}` : "Nothing to split.");
	if (process.env.GITHUB_OUTPUT)
		appendFileSync(process.env.GITHUB_OUTPUT, `file=${found}\nbranch=${found && branchOf(found)}\n`);
} else if (command === "run" && file && out) await run(file, out);
else if (command === "apply" && file && out) await apply(file, out);
else throw new Error("Usage: bun scripts/split-tests.ts <find | run <file> <out> | apply <file> <out>>");
