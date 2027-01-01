import { expect, test } from "bun:test";

interface Job {
	concurrency?: { "cancel-in-progress": boolean; group: string };
	if?: string;
	name?: string;
	needs?: string | string[];
	permissions?: Record<string, string>;
	strategy?: { matrix?: unknown };
	uses?: string;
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

test.each(["apps", "images"])("a failed CI cancels every build of %s through its own group", async kind => {
	const build = Object.values(await jobsOf(`${kind}.yml`))[0]!;
	const cancel = nightly[`cancel-${kind}`]!;
	expect(needsOf(cancel)).toEqual(expect.arrayContaining(["ci", "wait-ci"]));
	expect(cancel.concurrency).toEqual({ "cancel-in-progress": true, group: build.concurrency!.group });
	expect(build.concurrency!["cancel-in-progress"]).toBe(false);
});

// GitHub only groups the jobs of a called workflow, and that workflow never gets more permissions than its caller grants.
test("image builds are grouped in the run graph and may push packages", async () => {
	const build = Object.values(await jobsOf("images.yml"))[0]!;
	expect(nightly.images).toMatchObject({
		name: "Build images",
		permissions: build.permissions,
		uses: "./.github/workflows/images.yml",
	});
	expect(build.permissions).toEqual({ contents: "read", packages: "write" });
});

test("jobs of one matrix never share a run's concurrency group", async () => {
	const called = await Promise.all(["apps.yml", "images.yml"].map(jobsOf));
	const jobs = [nightly, ...called].flatMap(workflow => Object.values(workflow));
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

test("the verdict of the checks waits for every one of them", async () => {
	const { passed, ...checks } = await jobsOf("checks.yml");
	expect(needsOf(passed!).sort()).toEqual(Object.keys(checks).sort());
});

test("the browser scenarios are split in the planned shards", async () => {
	const { browser } = await jobsOf("checks.yml");
	expect(browser!.name).toContain("matrix.shard");
	expect(browser!.strategy!.matrix).toEqual({
		shard: "${{ fromJSON(needs.browser-plan.outputs.shards) }}",
	});
});
