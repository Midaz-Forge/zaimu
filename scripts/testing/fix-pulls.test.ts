import { expect, test } from "bun:test";
import { failedJobsOf, fixedIn, fixPulls } from "./fix-pulls";

const pull = (author: string, headRefName: string, isCrossRepository = false) => ({
	author: { login: author },
	headRefName,
	isCrossRepository,
});

test("selects the fix bot's pull requests", () => {
	expect(fixPulls([pull("zaimu-workflows[bot]", "fix-ci/52815360674")])).toHaveLength(1);
});

test("leaves people's and other bots' pull requests alone", () => {
	const pulls = [
		pull("aran", "fix-ci/manual"),
		pull("dependabot[bot]", "dependabot/bun"),
		pull("zaimu-workflows[bot]", "split-tests/foo"),
	];
	expect(fixPulls(pulls)).toEqual([]);
});

test("leaves a fork's pull request alone even with the same branch name", () => {
	expect(fixPulls([pull("zaimu-workflows[bot]", "fix-ci/1", true)])).toEqual([]);
});

test("accepts the login as a plain string", () => {
	expect(
		fixPulls([{ author: "zaimu-workflows[bot]", headRefName: "fix-ci/2", isCrossRepository: false }]),
	).toHaveLength(1);
});

const body = `Claude Code fixed checks that failed on \`main\` in [this run](https://example.test/runs/1).

Failed jobs:
- [CI / frontend (browser scenarios)](https://example.test/jobs/1)
- [CI / backend (integration tests 2/2)](https://example.test/jobs/2)
- [CI / backend (unit tests)](https://example.test/jobs/3)

These failed on \`main\` before the fix and pass with it:
- \`bun run test:browser\`
`;

const jobs = [
	{ conclusion: "success", name: "CI / frontend (browser scenarios)" },
	{ conclusion: "success", name: "CI / backend (integration tests 1/2)" },
	{ conclusion: "success", name: "CI / backend (integration tests 2/2)" },
	{ conclusion: "success", name: "CI / backend (unit tests)" },
];

test("reads the failed jobs of a fix", () => {
	expect(failedJobsOf(body)).toEqual([
		"CI / frontend (browser scenarios)",
		"CI / backend (integration tests 2/2)",
		"CI / backend (unit tests)",
	]);
});

test("a message that lists no failed jobs is not a fix report", () => {
	expect(failedJobsOf("CI on main passes again.")).toEqual([]);
});

test("the fix is obsolete when every failed job ran and passed", () => {
	expect(fixedIn(jobs, failedJobsOf(body))).toBe(true);
});

test("shards renumbered between runs still count as the same jobs", () => {
	const failed = ["CI / backend (integration tests 2/3)"];
	expect(
		fixedIn(
			[
				{ conclusion: "success", name: "CI / backend (integration tests 1/2)" },
				{ conclusion: "success", name: "CI / backend (integration tests 2/2)" },
			],
			failed,
		),
	).toBe(true);
});

test("a failed job that was not run, or was skipped, proves nothing", () => {
	expect(
		fixedIn(
			jobs.filter(job => !job.name.includes("browser")),
			failedJobsOf(body),
		),
	).toBe(false);
	expect(
		fixedIn(
			jobs.map(job => (job.name.includes("browser") ? { ...job, conclusion: "skipped" } : job)),
			failedJobsOf(body),
		),
	).toBe(false);
});

test("a job that fails again keeps the fix open", () => {
	expect(
		fixedIn(
			jobs.map(job => (job.name.includes("unit") ? { ...job, conclusion: "failure" } : job)),
			failedJobsOf(body),
		),
	).toBe(false);
});

test("without a list of failed jobs the fix is never closed", () => {
	expect(fixedIn(jobs, [])).toBe(false);
});
