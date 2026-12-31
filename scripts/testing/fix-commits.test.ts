import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { commitPlan, commitPlanProblems, parseCommitPlan } from "./fix-commits";

const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { force: true, recursive: true });
});

const changed = ["backend/src/a.ts", "backend/src/a.test.ts", "frontend/src/b.ts"];
const valid = {
	commits: [
		{
			body: "The adjustment used the wrong sign.",
			message: "fix(backend): keep the balance correct",
			paths: ["backend/src/a.ts", "backend/src/a.test.ts"],
		},
		{ message: "fix(frontend): show the corrected balance", paths: ["frontend/src/b.ts"] },
	],
	title: "fix: keep the balance correct",
};

test("a plan covering every changed path in scoped commits is accepted", () => {
	const reply = `The cause is the sign.\n\n\`\`\`json\n${JSON.stringify(valid)}\n\`\`\``;
	expect(parseCommitPlan(reply, changed)).toEqual({ plan: valid, problems: [] });
	expect(commitPlanProblems(valid, changed)).toEqual([]);
});

test("the last json block is the plan", () => {
	const reply = `\`\`\`json\n{"title":"old"}\n\`\`\`\n\`\`\`json\n${JSON.stringify(valid)}\n\`\`\``;
	expect(parseCommitPlan(reply, changed).plan).toEqual(valid);
});

test("the test manifest may ride along with any package commit", () => {
	const manifest = "scripts/testing/test-manifest.json";
	const paths = ["backend/src/a.ts", manifest];
	const plan = {
		commits: [
			{
				message: "test(backend): move a test file",
				paths,
			},
		],
		title: "fix: repair the checks that fail on main",
	};
	expect(commitPlanProblems(plan, paths)).toEqual([]);
	expect(
		commitPlanProblems(
			{
				commits: [{ message: "test(script): move a test file", paths }],
				title: "fix: repair the checks that fail on main",
			},
			paths,
		),
	).toHaveLength(1);
});

test.each([
	["no block", "A plain answer."],
	["invalid JSON", "```json\n{not json}\n```"],
	["a non-object plan", "```json\n[]\n```"],
	["an invalid title", `\`\`\`json\n${JSON.stringify({ ...valid, title: "fix: Repair it." })}\n\`\`\``],
	["an unscoped title type", `\`\`\`json\n${JSON.stringify({ ...valid, title: "update: do it" })}\n\`\`\``],
	[
		"a commit without scope",
		`\`\`\`json\n${JSON.stringify({ ...valid, commits: [{ message: "fix: do it", paths: changed }] })}\n\`\`\``,
	],
	[
		"a commit mixing packages",
		`\`\`\`json\n${JSON.stringify({ ...valid, commits: [{ message: "fix(backend): do it", paths: changed }] })}\n\`\`\``,
	],
	[
		"a scope that does not match the files",
		`\`\`\`json\n${JSON.stringify({ ...valid, commits: [{ message: "fix(frontend): do it", paths: changed.slice(0, 2) }, valid.commits[1]] })}\n\`\`\``,
	],
	[
		"a message ending with a period",
		`\`\`\`json\n${JSON.stringify({ ...valid, commits: [{ message: "fix(backend): do it.", paths: changed }] })}\n\`\`\``,
	],
	[
		"a message starting uppercase",
		`\`\`\`json\n${JSON.stringify({ ...valid, commits: [{ message: "fix(backend): Do it", paths: changed }] })}\n\`\`\``,
	],
	[
		"a missing path",
		`\`\`\`json\n${JSON.stringify({ ...valid, commits: [valid.commits[0], { ...valid.commits[1], paths: [] }] })}\n\`\`\``,
	],
])("rejects a plan with %s", (_, reply) => {
	expect(parseCommitPlan(reply, changed).problems.length).toBeGreaterThan(0);
});

test("rejects a plan that misses, repeats or invents paths", () => {
	expect(commitPlanProblems({ ...valid, commits: [valid.commits[0]] }, changed)).toEqual([
		"No commit includes `frontend/src/b.ts`.",
	]);
	expect(
		commitPlanProblems(
			{
				...valid,
				commits: [valid.commits[0], { message: "fix(backend): repeat", paths: ["backend/src/a.ts"] }],
			},
			changed,
		),
	).toEqual([
		"Commit 2: `backend/src/a.ts` is repeated in commit 1.",
		"No commit includes `frontend/src/b.ts`.",
	]);
	expect(
		commitPlanProblems(
			{
				...valid,
				commits: [
					valid.commits[0],
					{ ...valid.commits[1], paths: ["frontend/src/b.ts", "frontend/src/c.ts"] },
				],
			},
			changed,
		),
	).toEqual(["Commit 2: `frontend/src/c.ts` is not part of the fix."]);
});

test("rejects a commit with a non-text body", () => {
	const commit = { ...valid.commits[0], body: 42 };
	expect(commitPlanProblems({ ...valid, commits: [commit, valid.commits[1]] }, changed)).toHaveLength(1);
});

test("commits the staged changes atomically in the planned order", async () => {
	const cwd = mkdtempSync(join(tmpdir(), "zaimu-fix-commits-"));
	folders.push(cwd);
	const git = (...args: string[]) => {
		const { exitCode, stderr, stdout } = Bun.spawnSync(["git", ...args], { cwd });
		if (exitCode) throw new Error(stderr.toString());
		return stdout.toString().trim();
	};
	git("init", "--quiet", "--initial-branch=main");
	git("config", "user.name", "test");
	git("config", "user.email", "test@example.com");
	git("config", "commit.gpgsign", "false");
	git("config", "core.hooksPath", "/dev/null");
	const write = (path: string, content: string) => {
		mkdirSync(dirname(join(cwd, path)), { recursive: true });
		writeFileSync(join(cwd, path), content);
	};
	write("backend/b.ts", "remove me\n");
	write("backend/a.ts", "before\n");
	write("frontend/b.ts", "before\n");
	git("add", "--all");
	git("commit", "--quiet", "-m", "chore: base");

	write("backend/a.ts", "after\n");
	rmSync(join(cwd, "backend/b.ts"));
	write("backend/a.test.ts", "test\n");
	write("frontend/b.ts", "after\n");
	git("add", "--all");

	const plan = {
		commits: [
			{
				body: "B was obsolete.",
				message: "fix(backend): correct a and drop b",
				paths: ["backend/a.ts", "backend/b.ts", "backend/a.test.ts"],
			},
			{ message: "fix(frontend): show the corrected value", paths: ["frontend/b.ts"] },
		],
		title: valid.title,
	};
	await commitPlan(cwd, plan);

	expect(git("log", "--format=%s")).toBe(
		"fix(frontend): show the corrected value\nfix(backend): correct a and drop b\nchore: base",
	);
	expect(git("show", "--stat", "--format=%B", "HEAD~1")).toContain("B was obsolete.");
	expect(git("status", "--porcelain")).toBe("");
	expect(readFileSync(join(cwd, "backend/a.ts"), "utf8")).toBe("after\n");
	expect(git("ls-files")).not.toContain("backend/b.ts");
});
