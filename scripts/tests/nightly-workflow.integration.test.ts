import { expect, test } from "bun:test";

interface Job {
	concurrency?: { "cancel-in-progress": boolean; group: string };
	if?: string;
	needs?: string | string[];
	strategy?: { matrix?: unknown };
}

const root = `${import.meta.dir}/../..`;
const jobsOf = async (workflow: string) =>
	(
		Bun.YAML.parse(await Bun.file(`${root}/.github/workflows/${workflow}`).text()) as {
			jobs: Record<string, Job>;
		}
	).jobs;
const needsOf = (job: Job) => [job.needs ?? []].flat();
const nightly = await jobsOf("nightly.yml");

const ancestors = (name: string): string[] =>
	needsOf(nightly[name]!).flatMap(parent => [parent, ...ancestors(parent)]);

test("app builds never wait for CI, their publication always does", () => {
	for (const ci of ["ci", "wait-ci"]) {
		expect(ancestors("apps")).not.toContain(ci);
		expect(needsOf(nightly["apps-publish"]!)).toContain(ci);
		expect(nightly["apps-publish"]!.if).toContain(`needs.${ci}.result == 'success'`);
		expect(nightly["apps-publish"]!.if).toContain(`needs.${ci}.result != 'failure'`);
	}
});

test("a failed CI cancels every app build through its own group", async () => {
	const build = Object.values(await jobsOf("apps.yml"))[0]!;
	const cancel = nightly["cancel-apps"]!;
	expect(needsOf(cancel)).toEqual(expect.arrayContaining(["ci", "wait-ci"]));
	expect(cancel.concurrency).toEqual({ "cancel-in-progress": true, group: build.concurrency!.group });
	expect(build.concurrency!["cancel-in-progress"]).toBe(false);
});

test("jobs of one matrix never share a run's concurrency group", async () => {
	const jobs = [...Object.values(nightly), ...Object.values(await jobsOf("apps.yml"))];
	for (const { concurrency, strategy } of jobs) {
		if (strategy?.matrix && concurrency) expect(concurrency.group).toContain("matrix.");
	}
});

// One of `ci` and `wait-ci` is always skipped, and without a status function a skipped need skips the job.
test("jobs after CI run although one of its two jobs is skipped", () => {
	const afterCi = Object.values(nightly).filter(job =>
		["ci", "wait-ci"].every(ci => needsOf(job).includes(ci)),
	);
	expect(afterCi.length).toBeGreaterThan(1);
	for (const job of afterCi) expect(job.if).toMatch(/!cancelled\(\)|always\(\)/);
});
