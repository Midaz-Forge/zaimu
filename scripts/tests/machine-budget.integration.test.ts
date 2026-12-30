import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type RunRecord, summarize } from "../machine-budget";

const root = resolve(import.meta.dir, "../..");
const script = join(root, "scripts/machine-budget.ts");
const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { force: true, recursive: true });
});

/** A machine with room for two more commands, unless `overrides` says otherwise. */
function machine(overrides: Record<string, string> = {}) {
	const folder = mkdtempSync(join(tmpdir(), "machine-budget-"));
	folders.push(folder);
	const log = join(folder, "log");
	const env = {
		...process.env,
		BROWSER_BUDGET_DIR: join(folder, "locks"),
		BROWSER_BUDGET_HELD: "",
		CI: "",
		HEAVY_BUDGET_HELD: "",
		HEAVY_BUDGET_LEEWAY_SLOTS: "2",
		HEAVY_BUDGET_MAX_LOAD_PER_CPU: "99999",
		HEAVY_BUDGET_MIN_MEMORY_MB: "0",
		HEAVY_BUDGET_SETTLE_MS: "0",
		...overrides,
	};
	const start = (command: string) =>
		Bun.spawn(["bun", script, "sh", "-c", command], { env, stderr: "ignore" });
	const lines = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
	/** The most commands that were running together. */
	const peak = async (count: number) => {
		const runs = Array.from({ length: count }, () =>
			start(`echo in >> ${log}; sleep 1.5; echo out >> ${log}`),
		);
		await Promise.all(runs.map(run => run.exited));
		let running = 0;
		return Math.max(...lines().map(line => (running += line === "in" ? 1 : -1)));
	};
	return { env, folder, lines, log, peak, start };
}

test("the number of heavy commands follows the free resources", async () => {
	expect(await machine().peak(4)).toBe(3);
	expect(await machine({ HEAVY_BUDGET_MIN_MEMORY_MB: "999999999" }).peak(2)).toBe(1);
	expect(await machine({ HEAVY_BUDGET_SETTLE_MS: "60000" }).peak(3)).toBe(2);
}, 40_000);

test("CI and whoever already holds a slot do not wait", async () => {
	for (const name of ["CI", "HEAVY_BUDGET_HELD", "BROWSER_BUDGET_HELD"]) {
		const { env, folder, start } = machine({ [name]: "1" });
		expect(await start("exit 7").exited).toBe(7);
		expect(existsSync(env.BROWSER_BUDGET_DIR)).toBe(false);
		expect(folder).toBeTruthy();
	}
});

test("each run is recorded without its command, and the summary shows waits and durations", async () => {
	const { env, start } = machine();
	expect(await start("echo secret-argument > /dev/null; exit 3").exited).toBe(3);
	const text = readFileSync(join(env.BROWSER_BUDGET_DIR, "runs.jsonl"), "utf8");
	expect(text).not.toContain("secret-argument");
	const record = JSON.parse(text) as RunRecord;
	expect(record).toMatchObject({ code: 3, pool: "heavy", slot: 0 });
	expect(
		summarize([
			{ ...record, project: "app", ranMs: 1000, waitedMs: 0 },
			{ ...record, project: "app", ranMs: 3000, waitedMs: 2000 },
			{ ...record, project: "app", ranMs: 9000, waitedMs: 8000 },
		]),
	).toEqual(["heavy app: 3 runs, waited 2.0 s (max 8.0 s), ran 3.0 s (max 9.0 s)"]);
});
