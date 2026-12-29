/**
 * Runs a browser command (Playwright tests, screenshots or ad-hoc Chromium automation) inside a
 * machine-wide resource budget, so parallel agent sessions cannot starve the local LLM gateway.
 *
 * Usage:
 *   bun scripts/browser-budget.ts <command> [args...]
 *   bun run browser -- <command> [args...]
 *   (inside frontend/) bun ../scripts/browser-budget.ts bunx --no-install playwright test
 *
 * Every invocation:
 *   - takes one of BROWSER_BUDGET_SLOTS machine-wide slots (default 1), waiting in a queue until
 *     one is free (BROWSER_BUDGET_WAIT_MS, default 30 minutes);
 *   - runs pinned to BROWSER_BUDGET_CPUS CPUs (default 2) at idle IO priority and nice 19;
 *   - forces Playwright test runs to BROWSER_BUDGET_WORKERS workers (default 1), overriding any
 *     --workers or -j flag;
 *   - kills its whole process group on exit, SIGINT, SIGTERM and SIGHUP, so no headless Chromium
 *     outlives the command.
 *
 * Nested invocations (a budgeted script calling another one) pass straight through through
 * BROWSER_BUDGET_HELD=1. Locks live in
 * ${BROWSER_BUDGET_DIR:-${XDG_RUNTIME_DIR:-tmpdir()}/agent-browser-budget} and are shared by every
 * checkout and every session on the machine.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { availableParallelism, constants, tmpdir } from "node:os";
import { join } from "node:path";

const DEFAULT_SLOTS = 1;
const DEFAULT_CPUS = 2;
const DEFAULT_WORKERS = 1;
const DEFAULT_WAIT_MS = 30 * 60 * 1000;
const SLOT_BUSY = 86;

const positiveInt = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const budgetConfig = (env: NodeJS.ProcessEnv = process.env) => ({
	cpus: positiveInt(env.BROWSER_BUDGET_CPUS, DEFAULT_CPUS),
	dir: env.BROWSER_BUDGET_DIR ?? join(env.XDG_RUNTIME_DIR ?? tmpdir(), "agent-browser-budget"),
	slots: positiveInt(env.BROWSER_BUDGET_SLOTS, DEFAULT_SLOTS),
	waitMs: positiveInt(env.BROWSER_BUDGET_WAIT_MS, DEFAULT_WAIT_MS),
	workers: positiveInt(env.BROWSER_BUDGET_WORKERS, DEFAULT_WORKERS),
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

const parseCpuList = (list: string) => {
	const cpus: number[] = [];
	for (const part of list.split(",")) {
		const [start, end] = part.split("-").map(Number);
		if (start === undefined || Number.isNaN(start)) continue;
		const last = end === undefined || Number.isNaN(end) ? start : end;
		for (let cpu = start; cpu <= last; cpu++) cpus.push(cpu);
	}
	return cpus;
};

const allowedCpus = () => {
	try {
		const status = readFileSync("/proc/self/status", "utf8");
		const match = status.match(/^Cpus_allowed_list:\s*(.+)$/m);
		const cpus = match?.[1] ? parseCpuList(match[1].trim()) : [];
		if (cpus.length) return cpus;
	} catch {
		// Not Linux: fall back to the reported parallelism.
	}
	return Array.from({ length: availableParallelism() }, (_, index) => index);
};

const resourcePrefix = (wanted: number) => {
	const prefix: string[] = [];
	const all = allowedCpus();
	if (wanted < all.length && Bun.which("taskset")) {
		prefix.push("taskset", "-c", all.slice(all.length - wanted).join(","));
	}
	if (Bun.which("ionice")) prefix.push("ionice", "-c", "3");
	if (Bun.which("nice")) prefix.push("nice", "-n", "19");
	return prefix;
};

const run = (command: string[], env: NodeJS.ProcessEnv) =>
	new Promise<number>(resolve => {
		const child = spawn(command[0]!, command.slice(1), { detached: true, env, stdio: "inherit" });
		let settled = false;
		const killGroup = (signal: NodeJS.Signals | 0) => {
			if (!child.pid) return;
			try {
				process.kill(-child.pid, signal);
			} catch {
				// The process group already ended.
			}
		};
		const onSignal = (signal: NodeJS.Signals) => () => killGroup(signal);
		const handlers = (["SIGINT", "SIGTERM", "SIGHUP"] as const).map(signal => ({
			handler: onSignal(signal),
			signal,
		}));
		for (const { handler, signal } of handlers) process.on(signal, handler);
		const finish = (code: number) => {
			if (settled) return;
			settled = true;
			for (const { handler, signal } of handlers) process.off(signal, handler);
			killGroup("SIGKILL");
			resolve(code);
		};
		child.on("error", error => {
			console.error(`browser-budget: ${error.message}`);
			finish(127);
		});
		child.on("exit", (code, signal) => {
			finish(code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1));
		});
	});

const main = async () => {
	const rawArgs = process.argv.slice(2);
	if (rawArgs.length === 0) {
		console.error("Usage: bun scripts/browser-budget.ts <command> [args...]");
		process.exit(2);
	}
	const config = budgetConfig();
	const args = guardPlaywrightArgs(rawArgs, config.workers);
	const env = {
		...process.env,
		BROWSER_BUDGET_HELD: "1",
		PLAYWRIGHT_WORKERS: String(config.workers),
	};
	if (process.env.BROWSER_BUDGET_HELD === "1") process.exit(await run(args, env));

	const base = [...resourcePrefix(config.cpus), ...args];
	const flock = Bun.which("flock");
	if (!flock) {
		console.error("browser-budget: flock not found; running without a machine-wide slot.");
		process.exit(await run(base, env));
	}
	mkdirSync(config.dir, { recursive: true });
	const deadline = Date.now() + config.waitMs;
	let announced = false;
	for (;;) {
		for (let slot = 0; slot < config.slots; slot++) {
			const lock = join(config.dir, `slot-${slot}.lock`);
			const code = await run([flock, "-n", "-E", String(SLOT_BUSY), lock, ...base], env);
			if (code !== SLOT_BUSY) process.exit(code);
		}
		if (Date.now() >= deadline) {
			console.error(
				`browser-budget: timed out after ${config.waitMs} ms waiting for one of ${config.slots} browser slot(s).`,
			);
			process.exit(1);
		}
		if (!announced) {
			console.error(
				`browser-budget: waiting for a free browser slot (${config.slots} busy across the machine)...`,
			);
			announced = true;
		}
		await Bun.sleep(500);
	}
};

if (import.meta.main) await main();
