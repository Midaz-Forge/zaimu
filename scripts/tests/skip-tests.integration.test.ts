import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

interface Job {
	if?: string;
	steps?: { name?: string; run?: string }[];
}
interface Check {
	conclusion: string | null;
	name: string;
}

const root = resolve(import.meta.dir, "../..");
const folder = mkdtempSync(join(tmpdir(), "skip-tests-"));
afterAll(() => rmSync(folder, { force: true, recursive: true }));

// Answers `gh api <path> --jq <filter>` from the CI run given in the environment.
writeFileSync(
	join(folder, "gh"),
	`#!/usr/bin/env bash
for arg; do
	case "$arg" in repos/*) path=$arg ;; esac
	[ "$previous" = "--jq" ] && filter=$arg
	previous=$arg
done
case "$path" in
	*/jobs\\?*) body=$FAKE_JOBS ;;
	*/ci.yml/runs\\?*) body='{"workflow_runs":[{"id":7}]}' ;;
	*) body=$FAKE_RUN ;;
esac
if [ -n "$filter" ]; then jq -r "$filter" <<< "$body"; else echo "$body"; fi
`,
);
chmodSync(join(folder, "gh"), 0o755);

async function runStep(
	{ job, step, workflow }: { job: string; step: string; workflow: string },
	checks: Check[],
	env: Record<string, string>,
) {
	const { jobs } = Bun.YAML.parse(await Bun.file(`${root}/.github/workflows/${workflow}`).text()) as {
		jobs: Record<string, Job>;
	};
	const script = jobs[job]?.steps?.find(({ name }) => name === step)?.run;
	if (!script) throw new Error(`${workflow} has no step "${step}"`);
	const result = Bun.spawnSync(["bash", "-e", "-c", script], {
		cwd: root,
		env: {
			COMMIT_MESSAGE: "",
			FAKE_JOBS: JSON.stringify({ jobs: checks }),
			FAKE_RUN: JSON.stringify({ conclusion: "success", status: "completed" }),
			GITHUB_REPOSITORY: "example/app",
			GITHUB_SHA: "abc",
			PATH: `${folder}:${process.env.PATH}`,
			SKIP_TESTS: "",
			...env,
		},
		stderr: "pipe",
		stdout: "pipe",
		timeout: 20_000,
	});
	return { code: result.exitCode, output: `${result.stdout}${result.stderr}` };
}

const waitForCi = (checks: Check[], env: Record<string, string>) =>
	runStep(
		{ job: "wait-ci", step: "Wait for CI workflow on this commit", workflow: "nightly.yml" },
		checks,
		env,
	);

const running: Check[] = [{ conclusion: null, name: "CI / Tests" }];
const failed: Check[] = [...running, { conclusion: "failure", name: "CI / Build" }];
const cancelled: Check[] = [
	{ conclusion: "cancelled", name: "CI / Tests" },
	{ conclusion: "failure", name: "CI / Passed" },
];
const marked = { COMMIT_MESSAGE: "fix: stop the crash [skip tests]\n\nDetails" };

test.each([
	["the commit subject", marked],
	["the input", { SKIP_TESTS: "true" }],
])("nightly does not wait for the tests when %s skips them", async (_, env) => {
	for (const checks of [running, cancelled]) {
		const { code, output } = await waitForCi(checks, env);
		expect(output).toContain("without waiting for its tests");
		expect(code).toBe(0);
	}
});

test("skipping the tests does not ignore a check that already failed", async () => {
	const { code, output } = await waitForCi(failed, marked);
	expect(output).toContain("Already failed in CI: CI / Build");
	expect(code).toBe(1);
});

test("nightly waits for CI when only the commit body mentions the marker", async () => {
	const { code, output } = await waitForCi(running, { COMMIT_MESSAGE: "docs: x\n\nExplain [skip tests]" });
	expect(output).toContain("CI passed.");
	expect(code).toBe(0);
});

test("stable requires CI unless the input skips it, and never accepts a failed check", async () => {
	const verify = (checks: Check[], SKIP_TESTS: string) =>
		runStep(
			{ job: "verify", step: "Require a CI run of this commit that passed", workflow: "stable.yml" },
			checks,
			{ SKIP_TESTS },
		);
	expect((await verify(running, "false")).code).toBe(1);
	expect((await verify(running, "true")).code).toBe(0);
	expect((await verify(failed, "true")).code).toBe(1);
	expect((await verify([{ conclusion: "success", name: "CI / Passed" }], "false")).code).toBe(0);
});
