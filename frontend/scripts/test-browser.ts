/**
 * Runs the functional browser scenarios inside the browser budget of the machine.
 *
 * Usage: bun -F frontend test:browser <spec name... | --all> [playwright arguments]
 *
 *   bun -F frontend test:browser                  run the scenarios the changed files reach
 *   bun -F frontend test:browser toasts.spec.ts   run the specs whose path matches the name
 *   bun -F frontend test:browser --all            run every scenario
 *   bun -F frontend test:browser toasts.spec.ts --headed
 *   bun -F frontend test:browser --shards         only write to $GITHUB_OUTPUT the shards the scenarios need (CI)
 *
 * Without names, a scenario runs when one of its files, fixture pages, routes or `covers()` entries changed: a shared
 * component selects every page and fixture that uses it, and nothing else. In CI the base commit's changed files come
 * from `BROWSER_CHANGED_FILES`; locally they are the working tree and the branch commits since `main`/`master`. When
 * Git cannot tell, every scenario runs.
 */
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { changedFiles, ciChanges, frontendChanges, readSources, selectAffected } from "./browser-affected";
import { choosesTests, planShards } from "./browser-selection";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const all = args.includes("--all");
const planning = args.includes("--shards");
const passed = args.filter(arg => arg !== "--all" && arg !== "--shards");

function writeShards(shards: string[]) {
	console.log(`Shards: ${JSON.stringify(shards)}`);
	if (process.env.GITHUB_OUTPUT)
		appendFileSync(process.env.GITHUB_OUTPUT, `shards=${JSON.stringify(shards)}\n`);
}

/** `undefined` when the changed files cannot be known: run every scenario. */
function affectedSpecs(): string[] | undefined {
	const fromCi = ciChanges(process.env);
	if (fromCi) return selectAffected(readSources(root), frontendChanges(fromCi));
	if (process.env.CI) {
		console.warn("BROWSER_CHANGED_FILES is missing: running every scenario.");
		return undefined;
	}
	const changed = changedFiles(resolve(root, ".."));
	if (changed === undefined) {
		console.warn("Git cannot tell what changed: running every scenario.");
		return undefined;
	}
	return selectAffected(readSources(root), frontendChanges(changed));
}

if (!all && !choosesTests(passed)) {
	const specs = affectedSpecs();
	if (specs) {
		if (!specs.length) {
			console.log("No browser scenario depends on the changed files.");
			if (planning) writeShards([]);
			process.exit(0);
		}
		console.log(`Running ${specs.length} affected browser scenario(s):\n  ${specs.join("\n  ")}`);
		passed.push(...specs);
	}
}

const command = [
	"bun",
	"../scripts/browser-budget.ts",
	"bunx",
	"--no-install",
	"playwright",
	"test",
	"--config",
	"playwright.browser.config.ts",
	...passed,
];
if (planning) {
	const listed = Bun.spawnSync([...command, "--list"], { cwd: root, stderr: "inherit" });
	const output = listed.stdout.toString();
	if (listed.exitCode) throw new Error(`Could not list the browser scenarios:\n${output}`);
	writeShards(planShards(output));
	process.exit(0);
}
const result = Bun.spawnSync(command, {
	cwd: root,
	stderr: "inherit",
	stdin: "inherit",
	stdout: "inherit",
});
process.exit(result.exitCode);
