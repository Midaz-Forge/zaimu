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
 *   - when every guaranteed slot is busy, may take a leeway slot (BROWSER_BUDGET_LEEWAY_SLOTS,
 *     default 1) only while the machine has free memory and CPU (BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB,
 *     default 4096, and BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU, default 1);
 *   - runs pinned to BROWSER_BUDGET_CPUS CPUs (default 2), a different set per slot, at idle IO
 *     priority and nice 19;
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
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { availableParallelism, constants, cpus, freemem, loadavg, tmpdir } from "node:os";
import { join } from "node:path";

const DEFAULT_SLOTS = 1;
const DEFAULT_LEEWAY_SLOTS = 1;
const DEFAULT_LEEWAY_MIN_MEMORY_MB = 4096;
const DEFAULT_LEEWAY_MAX_LOAD_PER_CPU = 1;
const DEFAULT_CPUS = 2;
const DEFAULT_WORKERS = 1;
const DEFAULT_WAIT_MS = 30 * 60 * 1000;
const SLOT_BUSY = 86;

const positiveInt = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};
const nonNegativeInt = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};
const nonNegativeNumber = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return value !== undefined && value !== "" && Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};
const positiveNumber = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return value !== undefined && value !== "" && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const budgetConfig = (env: NodeJS.ProcessEnv = process.env) => ({
	cpus: positiveInt(env.BROWSER_BUDGET_CPUS, DEFAULT_CPUS),
	dir: env.BROWSER_BUDGET_DIR ?? join(env.XDG_RUNTIME_DIR ?? tmpdir(), "agent-browser-budget"),
	leewayMaxLoadPerCpu: positiveNumber(
		env.BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU,
		DEFAULT_LEEWAY_MAX_LOAD_PER_CPU,
	),
	leewayMinMemoryMb: nonNegativeNumber(
		env.BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB,
		DEFAULT_LEEWAY_MIN_MEMORY_MB,
	),
	leewaySlots: nonNegativeInt(env.BROWSER_BUDGET_LEEWAY_SLOTS, DEFAULT_LEEWAY_SLOTS),
	slots: positiveInt(env.BROWSER_BUDGET_SLOTS, DEFAULT_SLOTS),
	waitMs: positiveInt(env.BROWSER_BUDGET_WAIT_MS, DEFAULT_WAIT_MS),
	workers: positiveInt(env.BROWSER_BUDGET_WORKERS, DEFAULT_WORKERS),
});

export interface MachineResources {
	loadPerCpu: number;
	memoryMb: number;
}

export const leewayAvailable = (
	resources: MachineResources,
	limits: { maxLoadPerCpu: number; minMemoryMb: number },
) => resources.memoryMb >= limits.minMemoryMb && resources.loadPerCpu <= limits.maxLoadPerCpu;

/** Machine-wide available memory (not cache) and 1-minute load per logical CPU. */
export const machineResources = (): MachineResources => {
	let memoryMb = freemem() / (1024 * 1024);
	try {
		const meminfo = readFileSync("/proc/meminfo", "utf8");
		const match = meminfo.match(/^MemAvailable:\s*(\d+)\s*kB$/m);
		if (match?.[1]) memoryMb = Number(match[1]) / 1024;
	} catch {
		// Not Linux: the OS free-memory reading is the best available estimate.
	}
	let totalCpus = 1;
	try {
		totalCpus = Math.max(1, cpus().length);
	} catch {
		// Falls back to one CPU.
	}
	const load = loadavg?.();
	return { loadPerCpu: (load?.[0] ?? 0) / totalCpus, memoryMb };
};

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

/**
 * CPUs for one slot: guaranteed and leeway slots use distinct slices so two concurrent runs do
 * not share the same pinned CPUs. Slot 0 keeps the historical last-CPU slice.
 */
const slotCpus = (wanted: number, slotIndex: number) => {
	const all = allowedCpus();
	if (wanted >= all.length) return all;
	const chunks = Math.max(1, Math.floor(all.length / wanted));
	const chunk = chunks - 1 - (slotIndex % chunks);
	const start = chunk * wanted;
	return all.slice(start, start + wanted);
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
	if (launchesNoBrowser(args)) process.exit(await run(args, env));

	const flock = Bun.which("flock");
	if (!flock) {
		console.error("browser-budget: flock not found; running without a machine-wide slot.");
		process.exit(await run([...resourcePrefix(config.cpus, 0), ...args], env));
	}
	mkdirSync(config.dir, { recursive: true });
	const deadline = Date.now() + config.waitMs;
	let announced = false;
	for (;;) {
		for (let slot = 0; slot < config.slots; slot++) {
			const lock = join(config.dir, `slot-${slot}.lock`);
			const code = await run(
				[flock, "-n", "-E", String(SLOT_BUSY), lock, ...resourcePrefix(config.cpus, slot), ...args],
				env,
			);
			if (code !== SLOT_BUSY) process.exit(code);
		}
		const resources = config.leewaySlots > 0 ? machineResources() : null;
		const limits = {
			maxLoadPerCpu: config.leewayMaxLoadPerCpu,
			minMemoryMb: config.leewayMinMemoryMb,
		};
		if (resources && leewayAvailable(resources, limits)) {
			for (let leeway = 0; leeway < config.leewaySlots; leeway++) {
				const lock = join(config.dir, `leeway-${leeway}.lock`);
				const code = await run(
					[
						flock,
						"-n",
						"-E",
						String(SLOT_BUSY),
						lock,
						...resourcePrefix(config.cpus, config.slots + leeway),
						...args,
					],
					env,
				);
				if (code !== SLOT_BUSY) process.exit(code);
			}
		}
		if (Date.now() >= deadline) {
			console.error(
				`browser-budget: timed out after ${config.waitMs} ms waiting for one of ${config.slots} browser slot(s) and ${config.leewaySlots} leeway slot(s).`,
			);
			process.exit(1);
		}
		if (!announced) {
			const reason =
				config.leewaySlots === 0
					? "leeway disabled"
					: resources && !leewayAvailable(resources, limits)
						? `leeway unavailable (${Math.round(resources.memoryMb)} MB free, load ${resources.loadPerCpu.toFixed(2)}/CPU)`
						: "leeway busy";
			console.error(
				`browser-budget: waiting for a free browser slot (${config.slots} busy across the machine; ${reason})...`,
			);
			announced = true;
		}
		await Bun.sleep(500);
	}
};

if (import.meta.main) await main();
