import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { branchProblems, joinBranch } from "./fix-branch";

const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { force: true, recursive: true });
});

/** A repository whose main and fix branch each changed `files` after a common commit. */
function repository(main: Record<string, string>, fix: Record<string, string>) {
	const cwd = mkdtempSync(join(tmpdir(), "zaimu-fix-branch-"));
	folders.push(cwd);
	const git = (...args: string[]) => {
		const { exitCode, stderr, stdout } = Bun.spawnSync(["git", ...args], { cwd });
		if (exitCode) throw new Error(stderr.toString());
		return stdout.toString().trim();
	};
	const commit = (files: Record<string, string>) => {
		for (const [path, content] of Object.entries(files)) {
			mkdirSync(dirname(join(cwd, path)), { recursive: true });
			writeFileSync(join(cwd, path), content);
		}
		git("add", "--all");
		git("commit", "--quiet", "-m", "change");
		return git("rev-parse", "HEAD");
	};
	git("init", "--quiet", "--initial-branch=main");
	git("config", "user.name", "test");
	git("config", "user.email", "test@example.com");
	git("config", "commit.gpgsign", "false");
	git("config", "core.hooksPath", "/dev/null");
	commit({ "backend/a.ts": "base\n" });
	git("checkout", "--quiet", "-b", "fix");
	const head = commit(fix);
	git("checkout", "--quiet", "main");
	const base = commit(main);
	return { base, cwd, git, head };
}

test("the open fix is continued with the current main, keeping its commits", async () => {
	const { base, cwd, git, head } = repository({ "backend/b.ts": "main\n" }, { "backend/a.ts": "fixed\n" });
	await joinBranch(head, cwd);
	expect(readFileSync(join(cwd, "backend/a.ts"), "utf8")).toBe("fixed\n");
	expect(readFileSync(join(cwd, "backend/b.ts"), "utf8")).toBe("main\n");
	expect(git("rev-parse", "HEAD^1", "HEAD^2").split("\n")).toEqual([head, base]);
});

test("a branch in conflict with main is left alone", async () => {
	const { base, cwd, git, head } = repository({ "backend/a.ts": "main\n" }, { "backend/a.ts": "fixed\n" });
	expect(await branchProblems(head, cwd)).toEqual(["The branch conflicts with main."]);
	expect(joinBranch(head, cwd)).rejects.toThrow("conflicts");
	expect(git("rev-parse", "HEAD")).toBe(base);
	expect(git("status", "--porcelain")).toBe("");
});

test("a branch that changes scripts or workflows never runs near the credentials", async () => {
	const { cwd, head } = repository(
		{ "backend/b.ts": "main\n" },
		{ ".github/workflows/ci.yml": "x\n", "scripts/fix-ci.ts": "x\n" },
	);
	expect(await branchProblems(head, cwd)).toHaveLength(2);
});
