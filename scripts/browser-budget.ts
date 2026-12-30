/**
 * Runs a browser command (Playwright tests, screenshots or ad-hoc Chromium automation) inside a
 * machine-wide resource budget, so parallel agent sessions cannot starve the local LLM gateway.
 *
 * Usage:
 *   bun scripts/browser-budget.ts <command> [args...]
 *   bun run browser -- <command> [args...]
 *   bun run browser --stats                     waits and durations of the last runs
 *   (inside frontend/) bun ../scripts/browser-budget.ts bunx --no-install playwright test
 *
 * Every invocation:
 *   - takes one of BROWSER_BUDGET_SLOTS machine-wide slots (default 1), waiting in order
 *     of arrival until one is free (BROWSER_BUDGET_WAIT_MS, default 30 minutes);
 *   - when every guaranteed slot is busy, may take a leeway slot (BROWSER_BUDGET_LEEWAY_SLOTS,
 *     default 1) only while the machine has free memory and CPU (BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB,
 *     default 4096, and BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU, default 1);
 *   - runs pinned to BROWSER_BUDGET_CPUS CPUs (default 2), a different set per slot, at idle IO
 *     priority and nice 19;
 *   - gets its own port in BROWSER_PORT (5189 plus the slot), for the server a Playwright config starts;
 *   - forces Playwright test runs to BROWSER_BUDGET_WORKERS workers (default 1), overriding any
 *     --workers or -j flag;
 *   - kills its whole process group on exit, SIGINT, SIGTERM and SIGHUP, so no headless Chromium
 *     outlives the command.
 *
 * Playwright metadata commands that launch no browser (test --list, --help and --version) run
 * directly without taking a slot. Builds, codegen and tests that need no browser should not be
 * wrapped at all; use the project's plain unit/component test runner for those.
 *
 * Nested invocations (a budgeted script calling another one) pass straight through through
 * BROWSER_BUDGET_HELD=1. Locks live in
 * ${BROWSER_BUDGET_DIR:-${XDG_RUNTIME_DIR:-tmpdir()}/agent-browser-budget} and are shared by every
 * checkout and every session on the machine.
 */
import {
	allowedCpus,
	budgetDir,
	nonNegativeInt,
	nonNegativeNumber,
	type Pool,
	positiveInt,
	positiveNumber,
	printStats,
	run,
	runInPool,
	slotCpus,
} from "./machine-budget";

/** First port of the servers Playwright configs start; each slot adds its number. */
const FIRST_PORT = 5189;

export const browserPool = (env: NodeJS.ProcessEnv = process.env): Pool => ({
	dir: budgetDir(env),
	leewayMaxLoadPerCpu: positiveNumber(env.BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU, 1),
	leewayMinMemoryMb: nonNegativeNumber(env.BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB, 4096),
	leewaySlots: nonNegativeInt(env.BROWSER_BUDGET_LEEWAY_SLOTS, 1),
	name: "browser",
	settleMs: 0,
	slots: positiveInt(env.BROWSER_BUDGET_SLOTS, 1),
	waitMs: positiveInt(env.BROWSER_BUDGET_WAIT_MS, 30 * 60 * 1000),
});

const PLAYWRIGHT_BINARY = /(?:^|[\\/])playwright(?:\.(?:cmd|exe))?$/i;

/** Forces a Playwright `test` invocation to the budgeted worker count, replacing any existing flag. */
export const guardPlaywrightArgs = (args: string[], workers: number) => {
	const binary = args.findIndex(arg => PLAYWRIGHT_BINARY.test(arg));
	if (binary === -1 || args[binary + 1] !== "test") return args;
	const guarded: string[] = [];
	for (let index = 0; index < args.length; index++) {
		const arg = args[index]!;
		if (index <= binary + 1) {
			guarded.push(arg);
			continue;
		}
		if (arg === "--workers" || arg === "-j") {
			index++;
			continue;
		}
		if (arg.startsWith("--workers=") || arg.startsWith("-j=") || /^-j\d+$/.test(arg)) continue;
		guarded.push(arg);
	}
	guarded.splice(binary + 2, 0, `--workers=${workers}`);
	return guarded;
};

/** Playwright commands that only read metadata and launch no browser. */
export const launchesNoBrowser = (args: string[]) => {
	const binary = args.findIndex(arg => PLAYWRIGHT_BINARY.test(arg));
	if (binary === -1) return false;
	const rest = args.slice(binary + 1);
	if (rest.includes("--help") || rest.includes("-h") || rest.includes("--version") || rest.includes("-V"))
		return true;
	return rest[0] === "test" && rest.includes("--list");
};

const resourcePrefix = (wanted: number, slotIndex: number) => {
	const prefix: string[] = [];
	const selected = slotCpus(wanted, slotIndex);
	if (selected.length < allowedCpus().length && Bun.which("taskset"))
		prefix.push("taskset", "-c", selected.join(","));
	if (Bun.which("ionice")) prefix.push("ionice", "-c", "3");
	if (Bun.which("nice")) prefix.push("nice", "-n", "19");
	return prefix;
};

const main = async () => {
	const rawArgs = process.argv.slice(2);
	if (rawArgs[0] === "--stats") return printStats();
	if (rawArgs.length === 0) {
		console.error("Usage: bun scripts/browser-budget.ts <command> [args...] | --stats");
		process.exit(2);
	}
	const workers = positiveInt(process.env.BROWSER_BUDGET_WORKERS, 1);
	const cpus = positiveInt(process.env.BROWSER_BUDGET_CPUS, 2);
	const args = guardPlaywrightArgs(rawArgs, workers);
	const env = { ...process.env, BROWSER_BUDGET_HELD: "1", PLAYWRIGHT_WORKERS: String(workers) };
	if (process.env.BROWSER_BUDGET_HELD === "1" || launchesNoBrowser(args))
		process.exit(await run(args, env));
	process.exit(
		await runInPool(
			browserPool(),
			slot => [...resourcePrefix(cpus, slot), ...args],
			slot => ({ ...env, BROWSER_PORT: String(FIRST_PORT + slot) }),
		),
	);
};

if (import.meta.main) await main();
