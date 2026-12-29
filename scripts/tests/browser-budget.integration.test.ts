import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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
