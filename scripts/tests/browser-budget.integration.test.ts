import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchesNoBrowser } from "../browser-budget";
import { leewayAvailable } from "../machine-budget";

const root = resolve(import.meta.dir, "../..");
const script = join(root, "scripts/browser-budget.ts");

const scratch = () => {
	const directory = mkdtempSync(join(tmpdir(), "browser-budget-"));
	return {
		cleanup: () => rmSync(directory, { force: true, recursive: true }),
		directory,
		env: {
			...process.env,
			BROWSER_BUDGET_DIR: join(directory, "locks"),
			BROWSER_BUDGET_LEEWAY_SLOTS: "0",
			BROWSER_BUDGET_SLOTS: "1",
			BROWSER_BUDGET_WAIT_MS: "10000",
		},
	};
};

test("forces Playwright test runs to the budgeted worker count and exports PLAYWRIGHT_WORKERS", () => {
	const { cleanup, env } = scratch();
	try {
		const result = Bun.spawnSync(
			[
				"bun",
				script,
				"bun",
				"-e",
				"console.log(JSON.stringify([process.argv.slice(1), process.env.PLAYWRIGHT_WORKERS]))",
				"playwright",
				"test",
				"--workers=6",
				"-j",
				"4",
				"--repeat-each=3",
			],
			{ env, stderr: "pipe" },
		);
		expect(result.exitCode).toBe(0);
		const [args, workers] = JSON.parse(result.stdout.toString()) as [string[], string];
		expect(args).toEqual(["playwright", "test", "--workers=1", "--repeat-each=3"]);
		expect(workers).toBe("1");
	} finally {
		cleanup();
	}
});

test("serializes runs across slots and releases the slot when the command fails", async () => {
	const { cleanup, directory, env } = scratch();
	const log = join(directory, "order.log");
	try {
		const first = Bun.spawn(
			["bun", script, "sh", "-c", `echo start >> ${log}; sleep 1; echo end >> ${log}`],
			{
				env,
				stderr: "ignore",
			},
		);
		await Bun.sleep(250);
		const second = Bun.spawn(["bun", script, "sh", "-c", `echo second >> ${log}`], {
			env,
			stderr: "ignore",
		});
		expect(await first.exited).toBe(0);
		expect(await second.exited).toBe(0);
		expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["start", "end", "second"]);

		const failing = Bun.spawnSync(["bun", script, "sh", "-c", "exit 7"], { env, stderr: "ignore" });
		expect(failing.exitCode).toBe(7);
		const after = Bun.spawnSync(["bun", script, "sh", "-c", "echo ok"], { env, stderr: "ignore" });
		expect(after.exitCode).toBe(0);
	} finally {
		cleanup();
	}
}, 15_000);

test("leeway is granted only with enough free memory and CPU headroom", () => {
	const limits = { maxLoadPerCpu: 1, minMemoryMb: 4096 };
	expect(leewayAvailable({ loadPerCpu: 0.5, memoryMb: 8192 }, limits)).toBe(true);
	expect(leewayAvailable({ loadPerCpu: 1, memoryMb: 4096 }, limits)).toBe(true);
	expect(leewayAvailable({ loadPerCpu: 1.1, memoryMb: 8192 }, limits)).toBe(false);
	expect(leewayAvailable({ loadPerCpu: 0.2, memoryMb: 2048 }, limits)).toBe(false);
	expect(launchesNoBrowser(["bunx", "playwright", "test", "--list"])).toBe(true);
	expect(launchesNoBrowser(["bunx", "playwright", "--version"])).toBe(true);
	expect(launchesNoBrowser(["bunx", "playwright", "test", "home.spec.ts"])).toBe(false);
});

test("a free machine lets a leeway run start beside a busy slot and denies it when memory is short", async () => {
	const first = scratch();
	const second = scratch();
	try {
		const allowedLog = join(first.directory, "allowed.log");
		const allowedEnv = {
			...first.env,
			BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU: "99999",
			BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB: "0",
			BROWSER_BUDGET_LEEWAY_SLOTS: "1",
		};
		const running = Bun.spawn(
			["bun", script, "sh", "-c", `echo start >> ${allowedLog}; sleep 1; echo end >> ${allowedLog}`],
			{ env: allowedEnv, stderr: "ignore" },
		);
		await Bun.sleep(250);
		const beside = Bun.spawn(["bun", script, "sh", "-c", `echo second >> ${allowedLog}`], {
			env: allowedEnv,
			stderr: "ignore",
		});
		expect(await beside.exited).toBe(0);
		expect(await running.exited).toBe(0);
		expect(readFileSync(allowedLog, "utf8").trim().split("\n")).toEqual(["start", "second", "end"]);

		const deniedLog = join(second.directory, "denied.log");
		const deniedEnv = {
			...second.env,
			BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU: "99999",
			BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB: "999999999",
			BROWSER_BUDGET_LEEWAY_SLOTS: "1",
		};
		const busy = Bun.spawn(
			["bun", script, "sh", "-c", `echo start >> ${deniedLog}; sleep 1; echo end >> ${deniedLog}`],
			{ env: deniedEnv, stderr: "ignore" },
		);
		await Bun.sleep(250);
		const waiting = Bun.spawn(["bun", script, "sh", "-c", `echo second >> ${deniedLog}`], {
			env: deniedEnv,
			stderr: "ignore",
		});
		expect(await busy.exited).toBe(0);
		expect(await waiting.exited).toBe(0);
		expect(readFileSync(deniedLog, "utf8").trim().split("\n")).toEqual(["start", "end", "second"]);
	} finally {
		first.cleanup();
		second.cleanup();
	}
}, 20_000);

const LEEWAY_OPEN = {
	BROWSER_BUDGET_LEEWAY_MAX_LOAD_PER_CPU: "99999",
	BROWSER_BUDGET_LEEWAY_MIN_MEMORY_MB: "0",
	BROWSER_BUDGET_LEEWAY_SLOTS: "1",
};

test("simultaneous runs get different ports for their servers", async () => {
	const { cleanup, env } = scratch();
	try {
		const runs = [1, 2].map(() =>
			Bun.spawn(["bun", script, "sh", "-c", "echo $BROWSER_PORT; sleep 1.5"], {
				env: { ...env, ...LEEWAY_OPEN },
				stderr: "ignore",
				stdout: "pipe",
			}),
		);
		const ports = await Promise.all(runs.map(run => new Response(run.stdout).text()));
		expect(ports.map(port => port.trim()).sort()).toEqual(["5189", "5190"]);
	} finally {
		cleanup();
	}
}, 20_000);

test("runs start in order of arrival, and one killed while waiting loses its place", async () => {
	const { cleanup, directory, env } = scratch();
	const log = join(directory, "order.log");
	const start = (name: string, seconds: number) =>
		Bun.spawn(["bun", script, "sh", "-c", `echo ${name} >> ${log}; sleep ${seconds}`], {
			env: { ...env, BROWSER_BUDGET_WAIT_MS: "20000" },
			stderr: "ignore",
		});
	try {
		const runs = [];
		for (const name of ["first", "second", "killed", "third", "fourth"]) {
			runs.push(start(name, name === "first" ? 3 : 0));
			await Bun.sleep(400);
		}
		runs[2]!.kill("SIGKILL");
		await Promise.all(runs.map(run => run.exited));
		expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["first", "second", "third", "fourth"]);
	} finally {
		cleanup();
	}
}, 30_000);

test("a command that answers like a busy slot runs only once", () => {
	const { cleanup, directory, env } = scratch();
	const log = join(directory, "once.log");
	try {
		const result = Bun.spawnSync(["bun", script, "sh", "-c", `echo ran >> ${log}; exit 86`], { env });
		expect(result.exitCode).toBe(86);
		expect(readFileSync(log, "utf8")).toBe("ran\n");
	} finally {
		cleanup();
	}
});
