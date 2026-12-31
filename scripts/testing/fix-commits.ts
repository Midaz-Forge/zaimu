/** The atomic commits an automatic CI fix is split into: checking the plan Claude Code writes and creating them. */
import { MANIFEST } from "./fix-check";

export interface FixCommit {
	body?: string;
	message: string;
	paths: string[];
}

export interface CommitPlan {
	commits: FixCommit[];
	title: string;
}

const TYPES = "build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test";
const SCOPED = new RegExp(`^(${TYPES})\\(([a-z0-9][a-z0-9/-]*)\\): [a-z0-9].*$`);
const UNSCOPED = new RegExp(`^(${TYPES})(\\(([a-z0-9][a-z0-9/-]*)\\))?: [a-z0-9].*$`);
const MAX_HEADER = 100;
const MAX_BODY = 4000;

/** The package scope of a path; the test manifest belongs to whichever package commit carries it. */
export function scopeOf(path: string) {
	if (path === MANIFEST) return undefined;
	const parts = path.split("/");
	return parts[0] === "packages" && parts.length > 2 ? parts[1] : parts[0];
}

function headerProblems(value: unknown, label: string, pattern: RegExp, example: string) {
	if (typeof value !== "string" || !value) return [`${label} needs a message.`];
	const problems: string[] = [];
	if (value.length > MAX_HEADER) problems.push(`${label} is longer than ${MAX_HEADER} characters.`);
	if (/[\r\n\0]/.test(value)) problems.push(`${label} must be a single line.`);
	if (value.endsWith(".")) problems.push(`${label} must not end with a period.`);
	if (!pattern.test(value))
		problems.push(`${label} \`${value}\` is not a Conventional Commit (for example \`${example}\`).`);
	return problems;
}

function scopeOfMessage(message: string) {
	return new RegExp(`^(${TYPES})\\(([^)]+)\\):`).exec(message)?.[2];
}

/** Everything wrong with a commit plan for the given changed paths; empty when it can be committed as written. */
export function commitPlanProblems(plan: unknown, changed: string[]): string[] {
	if (!plan || typeof plan !== "object" || Array.isArray(plan))
		return ["The commit plan must be an object with `title` and `commits`."];
	const { title, commits } = plan as { commits?: unknown; title?: unknown };
	// The title may be unscoped when the fix spans packages.
	const problems = headerProblems(title, "The pull request title", UNSCOPED, "fix: ...");
	if (!Array.isArray(commits) || !commits.length)
		return [...problems, "The commit plan needs a non-empty `commits` list."];
	const changedSet = new Set(changed);
	const committed = new Map<string, number>();
	commits.forEach((entry, index) => {
		const label = `Commit ${index + 1}`;
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
			problems.push(`${label} must be an object with \`message\` and \`paths\`.`);
			return;
		}
		const { message, body, paths } = entry as { body?: unknown; message?: unknown; paths?: unknown };
		problems.push(...headerProblems(message, label, SCOPED, "fix(backend): ..."));
		if (body !== undefined) {
			if (typeof body !== "string" || body.length > MAX_BODY || body.includes("\0"))
				problems.push(`${label}: the body must be plain text up to ${MAX_BODY} characters.`);
		}
		if (!Array.isArray(paths) || !paths.length || paths.some(path => typeof path !== "string")) {
			problems.push(`${label}: \`paths\` must be a non-empty list of file paths.`);
			return;
		}
		const typed = paths as string[];
		const scopes = new Set(typed.map(scopeOf).filter((scope): scope is string => Boolean(scope)));
		if (scopes.size > 1)
			problems.push(`${label} mixes packages (${[...scopes].join(", ")}); split it by package.`);
		const expected = scopes.size ? [...scopes][0]! : "scripts";
		if (typeof message === "string") {
			const declared = scopeOfMessage(message);
			if (declared && declared !== expected)
				problems.push(`${label}: scope \`${declared}\` does not match its files (\`${expected}\`).`);
		}
		for (const path of typed) {
			if (!changedSet.has(path)) problems.push(`${label}: \`${path}\` is not part of the fix.`);
			else if (committed.has(path))
				problems.push(`${label}: \`${path}\` is repeated in commit ${committed.get(path)! + 1}.`);
			else committed.set(path, index);
		}
	});
	for (const path of changed) if (!committed.has(path)) problems.push(`No commit includes \`${path}\`.`);
	return problems;
}

/** Reads the plan from the last ```json block of Claude Code's answer and checks it against the changed paths. */
export function parseCommitPlan(reply: string, changed: string[]): { plan?: CommitPlan; problems: string[] } {
	const blocks = [...reply.matchAll(/```json\s*\n([\s\S]*?)```/g)];
	const block = blocks.at(-1)?.[1];
	if (block === undefined) return { problems: ["End the answer with the commit plan in a ```json block."] };
	let data: unknown;
	try {
		data = JSON.parse(block);
	} catch (error) {
		return { problems: [`The commit plan is not valid JSON: ${(error as Error).message}`] };
	}
	const problems = commitPlanProblems(data, changed);
	return problems.length ? { problems } : { plan: data as CommitPlan, problems: [] };
}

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

/** Commits the staged changes in the order and grouping of a checked plan. */
export async function commitPlan(cwd: string, plan: CommitPlan) {
	await must(cwd, "reset", "--quiet", "HEAD");
	for (const commit of plan.commits) {
		await must(cwd, "add", "--all", "--", ...commit.paths);
		await must(
			cwd,
			"commit",
			"--quiet",
			"-m",
			commit.message,
			...(commit.body?.trim() ? ["-m", commit.body.trim()] : []),
		);
	}
	const remaining = (
		await must(cwd, "status", "--porcelain", "-z", "--untracked-files=all", "--no-renames")
	)
		.split("\0")
		.filter(Boolean);
	if (remaining.length) throw new Error("The commit plan left changes behind.");
}
