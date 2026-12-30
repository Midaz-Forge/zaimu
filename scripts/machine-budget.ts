/**
 * Shares this machine between parallel agent sessions: a command waits its turn and then holds one slot of a pool.
 *
 * Usage, for heavy work without a browser (builds):
 *   bun scripts/machine-budget.ts <command> [args...]
 *   bun scripts/machine-budget.ts --stats       waits and durations of the last runs, of every pool
 *
 * One heavy command always runs. More start while the machine has free memory and idle CPU, so the limit follows the
 * resources: up to one for every two CPUs, one new command each HEAVY_BUDGET_SETTLE_MS (default 15 s), because the load of the
 * previous one takes a while to show. Waiting commands start in order of arrival. CI runs the command directly.
 *
 * Browsers have their own pool, with stricter limits: scripts/browser-budget.ts. Locks, queues and the log live in
 * ${BROWSER_BUDGET_DIR:-${XDG_RUNTIME_DIR:-tmpdir()}/agent-browser-budget}, shared by every checkout and session.
 */
import { spawn } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { availableParallelism, constants, cpus, freemem, loadavg, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

const SLOT_BUSY = 86;
const POLL_MS = 500;

export const positiveInt = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};
export const nonNegativeInt = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};
export const nonNegativeNumber = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return value !== undefined && value !== "" && Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};
export const positiveNumber = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return value !== undefined && value !== "" && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export interface Pool {
	/** Names the locks and the queue. The browser pool has no prefix: older copies of the script use the same locks. */
	name: "browser" | "heavy";
	dir: string;
	/** Always available. */
	slots: number;
	/** Only while the machine has room. */
	leewaySlots: number;
	leewayMaxLoadPerCpu: number;
	leewayMinMemoryMb: number;
	/** Pause between two leeway runs, for the load of the first to become visible. */
	settleMs: number;
	waitMs: number;
}

export const budgetDir = (env: NodeJS.ProcessEnv = process.env) =>
	env.BROWSER_BUDGET_DIR ?? join(env.XDG_RUNTIME_DIR ?? tmpdir(), "agent-browser-budget");

export const heavyPool = (env: NodeJS.ProcessEnv = process.env): Pool => ({
	dir: budgetDir(env),
	leewayMaxLoadPerCpu: positiveNumber(env.HEAVY_BUDGET_MAX_LOAD_PER_CPU, 1),
	leewayMinMemoryMb: nonNegativeNumber(env.HEAVY_BUDGET_MIN_MEMORY_MB, 4096),
	leewaySlots: nonNegativeInt(
		env.HEAVY_BUDGET_LEEWAY_SLOTS,
		Math.max(0, Math.floor(availableParallelism() / 2) - 1),
	),
	name: "heavy",
	settleMs: nonNegativeInt(env.HEAVY_BUDGET_SETTLE_MS, 15_000),
	slots: 1,
	waitMs: positiveInt(env.HEAVY_BUDGET_WAIT_MS, 30 * 60 * 1000),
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

export const allowedCpus = () => {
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
export const slotCpus = (wanted: number, slotIndex: number) => {
	const all = allowedCpus();
	if (wanted >= all.length) return all;
	const chunks = Math.max(1, Math.floor(all.length / wanted));
	const chunk = chunks - 1 - (slotIndex % chunks);
	const start = chunk * wanted;
	return all.slice(start, start + wanted);
};

export const run = (command: string[], env: NodeJS.ProcessEnv) =>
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

/** Start time of a process, so a reused PID is not mistaken for the one that queued. */
const startOf = (pid: number) => {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? "";
	} catch {
		return "";
	}
};
const isAlive = (pid: number, start: string) => {
	try {
		process.kill(pid, 0);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
	}
	return startOf(pid) === start;
};

/** A place in the queue: `<arrival>-<pid>-<start>`. Tickets of processes that died are removed by whoever reads them. */
function takeTicket(queue: string) {
	mkdirSync(queue, { recursive: true });
	const ticket = `${String(Date.now()).padStart(15, "0")}-${process.pid}-${startOf(process.pid)}`;
	writeFileSync(join(queue, ticket), "");
	const isFirst = () => {
		for (const other of readdirSync(queue).sort()) {
			if (other === ticket) return true;
			const [, pid, start = ""] = other.split("-");
			if (isAlive(Number(pid), start)) return false;
			rmSync(join(queue, other), { force: true });
		}
		return true;
	};
	return { isFirst, path: join(queue, ticket) };
}

const modifiedAt = (path: string) => {
	try {
		return statSync(path).mtimeMs;
	} catch {
		return 0;
	}
};

/** Folder name of the checkout, the only thing the log says about what ran. */
function projectName() {
	for (let folder = process.cwd(); folder !== dirname(folder); folder = dirname(folder))
		if (existsSync(join(folder, ".git"))) return basename(folder);
	return basename(process.cwd());
}

export interface RunRecord {
	at: string;
	code: number;
	pool: string;
	project: string;
	ranMs: number;
	slot: number;
	waitedMs: number;
}

const logPath = (dir: string) => join(dir, "runs.jsonl");

/** Waits for a slot of `pool`, runs the command in it and returns its exit code. */
export async function runInPool(
	pool: Pool,
	commandFor: (slot: number) => string[],
	envFor: (slot: number) => NodeJS.ProcessEnv,
) {
	const label = `${pool.name}-budget`;
	const flock = Bun.which("flock");
	if (!flock) {
		console.error(`${label}: flock not found; running without a machine-wide slot.`);
		return run(commandFor(0), envFor(0));
	}
	const prefix = pool.name === "browser" ? "" : `${pool.name}-`;
	const grant = join(pool.dir, `${pool.name}-leeway-grant`);
	const ticket = takeTicket(join(pool.dir, `${pool.name}-queue`));
	const arrived = Date.now();

	/** The exit code, or undefined when the slot is taken. The next in the queue may try as soon as this one starts. */
	const attempt = async (lock: string, slot: number, leeway: boolean) => {
		const started = Date.now();
		const code = await run(
			[
				...[flock, "-n", "-E", String(SLOT_BUSY), join(pool.dir, lock)],
				...["sh", "-c", 'if [ -n "$1" ]; then touch "$1"; fi; rm -f "$0"; shift; exec "$@"'],
				...[ticket.path, leeway ? grant : "", ...commandFor(slot)],
			],
			envFor(slot),
		);
		// The ticket is gone once the slot was taken, whatever the command itself answers.
		if (code === SLOT_BUSY && existsSync(ticket.path)) return undefined;
		rmSync(ticket.path, { force: true });
		const record: RunRecord = {
			at: new Date(started).toISOString(),
			code,
			pool: pool.name,
			project: projectName(),
			ranMs: Date.now() - started,
			slot,
			waitedMs: started - arrived,
		};
		appendFileSync(logPath(pool.dir), `${JSON.stringify(record)}\n`);
		return code;
	};

	const limits = { maxLoadPerCpu: pool.leewayMaxLoadPerCpu, minMemoryMb: pool.leewayMinMemoryMb };
	let announced = false;
	for (;;) {
		let reason = "others arrived first";
		if (ticket.isFirst()) {
			for (let slot = 0; slot < pool.slots; slot++) {
				const code = await attempt(`${prefix}slot-${slot}.lock`, slot, false);
				if (code !== undefined) return code;
			}
			const resources = machineResources();
			if (pool.leewaySlots === 0) reason = "leeway disabled";
			else if (!leewayAvailable(resources, limits))
				reason = `leeway unavailable (${Math.round(resources.memoryMb)} MB free, load ${resources.loadPerCpu.toFixed(2)}/CPU)`;
			else if (Date.now() - modifiedAt(grant) < pool.settleMs) reason = "another run just started";
			else {
				reason = "leeway busy";
				for (let leeway = 0; leeway < pool.leewaySlots; leeway++) {
					const code = await attempt(`${prefix}leeway-${leeway}.lock`, pool.slots + leeway, true);
					if (code !== undefined) return code;
				}
			}
		}
		if (Date.now() - arrived >= pool.waitMs) {
			rmSync(ticket.path, { force: true });
			console.error(
				`${label}: timed out after ${pool.waitMs} ms waiting for one of ${pool.slots} ${pool.name} slot(s) and ${pool.leewaySlots} leeway slot(s).`,
			);
			return 1;
		}
		if (!announced) {
			console.error(`${label}: waiting for a free ${pool.name} slot (${reason})...`);
			announced = true;
		}
		await Bun.sleep(POLL_MS);
	}
}

const middle = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** One line per pool and project: how many runs, and the median and longest wait and duration, in seconds. */
export function summarize(records: RunRecord[]): string[] {
	const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
	const groups = Map.groupBy(records, ({ pool, project }) => `${pool} ${project}`);
	return [...groups].map(([name, runs]) => {
		const waits = runs.map(({ waitedMs }) => waitedMs);
		const durations = runs.map(({ ranMs }) => ranMs);
		return `${name}: ${runs.length} runs, waited ${seconds(middle(waits))} (max ${seconds(Math.max(...waits))}), ran ${seconds(middle(durations))} (max ${seconds(Math.max(...durations))})`;
	});
}

export function printStats() {
	const path = logPath(budgetDir());
	const lines = existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean) : [];
	console.log(summarize(lines.map(line => JSON.parse(line) as RunRecord)).join("\n") || "No runs yet.");
}

async function main() {
	const command = process.argv.slice(2);
	if (command[0] === "--stats") return printStats();
	if (!command.length) {
		console.error("Usage: bun scripts/machine-budget.ts <command> [args...] | --stats");
		process.exit(2);
	}
	// Whoever already holds a slot never waits for another one: two commands could wait for each other.
	const held = process.env.HEAVY_BUDGET_HELD === "1" || process.env.BROWSER_BUDGET_HELD === "1";
	if (held || process.env.CI) process.exit(await run(command, process.env));
	const nice = Bun.which("nice") ? ["nice", "-n", "10"] : [];
	process.exit(
		await runInPool(
			heavyPool(),
			() => [...nice, ...command],
			() => ({ ...process.env, HEAVY_BUDGET_HELD: "1" }),
		),
	);
}

if (import.meta.main) await main();
