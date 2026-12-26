/** Continuing the pull request of an earlier automatic fix: its branch, plus the current main. */
import { root } from "./agent-patch";
import { pathProblems } from "./fix-check";

async function git(cwd: string, ...args: string[]) {
	const child = Bun.spawn(["git", ...args], { cwd, stderr: "pipe", stdout: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { code, output: `${stdout}${stderr}`, stdout };
}

async function must(cwd: string, ...args: string[]) {
	const { code, output, stdout } = await git(cwd, ...args);
	if (code) throw new Error(`git ${args.join(" ")} failed (${code})\n${output}`);
	return stdout;
}

/** Why the branch at `head` cannot be continued on top of the checked out main; empty when it can. Changes nothing. */
export async function branchProblems(head: string, cwd = root) {
	const paths = await must(cwd, "diff", "--name-only", "--no-renames", "-z", `HEAD...${head}`);
	// Scripts, workflows or dependencies of an unreviewed branch must not run near the credentials.
	const problems = pathProblems(paths.split("\0").filter(Boolean));
	if (problems.length) return problems;
	const { code, output } = await git(cwd, "merge-tree", "--write-tree", "HEAD", head);
	if (code > 1) throw new Error(`git merge-tree failed (${code})\n${output}`);
	return code ? ["The branch conflicts with main."] : [];
}

/** Checks out the branch at `head` with the checked out main merged into it, so pushing it back is a fast-forward. */
export async function joinBranch(head: string, cwd = root) {
	const problems = await branchProblems(head, cwd);
	if (problems.length) throw new Error(`The branch cannot be continued:\n${problems.join("\n")}`);
	const main = (await must(cwd, "rev-parse", "HEAD")).trim();
	await must(cwd, "checkout", "--quiet", "--detach", head);
	await must(
		cwd,
		"-c",
		"core.hooksPath=/dev/null",
		"merge",
		"--quiet",
		"-m",
		"chore: merge main into the fix",
		main,
	);
}
