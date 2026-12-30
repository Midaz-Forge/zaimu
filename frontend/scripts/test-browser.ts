/**
 * Runs the functional browser scenarios inside the browser budget of the machine.
 *
 * Usage: bun -F frontend test:browser <spec name... | --all> [playwright arguments]
 *
 *   bun -F frontend test:browser toasts.spec.ts   run the specs whose path matches the name
 *   bun -F frontend test:browser --all            run every scenario
 *   bun -F frontend test:browser toasts.spec.ts --headed
 *
 * Outside CI nothing runs without a choice: the whole suite holds the browser of the machine for long, and CI runs it
 * before any production release.
 */
import { choosesTests } from "./browser-selection";

const args = process.argv.slice(2);
const all = args.includes("--all");
const passed = args.filter(arg => arg !== "--all");

if (!process.env.CI && !all && !choosesTests(passed)) {
	console.error(
		"Name the specs to run, for example `bun -F frontend test:browser toasts.spec.ts`. CI runs all of them; use --all to do it here.",
	);
	process.exit(2);
}

const result = Bun.spawnSync(
	[
		"bun",
		"../scripts/browser-budget.ts",
		"bunx",
		"--no-install",
		"playwright",
		"test",
		"--config",
		"playwright.browser.config.ts",
		...passed,
	],
	{ stderr: "inherit", stdin: "inherit", stdout: "inherit" },
);
process.exit(result.exitCode);
