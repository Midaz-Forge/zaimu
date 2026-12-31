/** What the scripts that let Claude Code change the repository in CI share (split-tests.ts, fix-ci.ts). */
import { resolve } from "node:path";
import { gh } from "./published-durations";

export const root = resolve(import.meta.dir, "../..");

export async function execute(command: string[], env: Record<string, string | undefined> = process.env) {
	const child = Bun.spawn(command, { cwd: root, env, stderr: "pipe", stdout: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { code, output: `${stdout}${stderr}`, stdout };
}

export async function must(...command: string[]) {
	const { code, output, stdout } = await execute(command);
	if (code) throw new Error(`${command.slice(0, 3).join(" ")} failed (${code})\n${output}`);
	return stdout;
}

export const baseText = (path: string) => must("git", "show", `HEAD:${path}`);

/** Every path that differs from the last commit; `created` marks the ones that did not exist. */
export async function changes() {
	const status = await must("git", "status", "--porcelain", "-z", "--untracked-files=all", "--no-renames");
	return status
		.split("\0")
		.filter(Boolean)
		.map(entry => ({ created: /^(\?\?|A)/.test(entry), path: entry.slice(3) }));
}

/** The environment for repository code: without the model's credentials. */
export const withoutCredentials = () =>
	Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("ANTHROPIC_")));

/** The bootstrap creates this environment only together with the gateway's credentials, so its existence turns the agents on. */
export async function agentsConfigured() {
	const names = await gh(
		...["api", "--paginate", "repos/{owner}/{repo}/environments?per_page=100"],
		...["--jq", ".environments[].name"],
	);
	if (names.split("\n").includes("ai-workflows")) return true;
	console.log("There is no `ai-workflows` environment (docs/development/ai.md).");
	return false;
}

/** Only file tools, never a shell. The gateway watches the spending; returns the final answer. */
export async function askClaude(prompt: string, ...extra: string[]) {
	const { AI_EFFORT: effort, AI_MODEL: model } = process.env;
	if (!effort || !model) throw new Error("AI_MODEL and AI_EFFORT are required (.github/vars/staging.env)");
	const { code, output, stdout } = await execute([
		...["claude", "--print", prompt, "--model", model, "--effort", effort, ...extra],
		...["--restricted", "--strict-mcp-config", "--tools", "Read,Edit,Write,Glob,Grep"],
		...["--permission-mode", "acceptEdits"],
	]);
	console.log(output);
	if (code) throw new Error(`claude failed (${code})`);
	return stdout;
}

/** The paths a patch touches, read without applying it. */
export async function patchPaths(patch: string) {
	const numstat = await must("git", "apply", "--numstat", "-z", patch);
	return numstat
		.split("\0")
		.filter(Boolean)
		.map(entry => entry.split("\t")[2] ?? entry);
}

/** Stages a patch whose paths were already checked; only regular files are accepted. */
export async function applyPatch(patch: string) {
	await must("git", "apply", "--index", patch);
	const modes = await must("git", "diff", "--cached", "--raw", "--no-renames", "HEAD");
	if (modes.split("\n").some(line => line && !/^:\d{6} (100644|000000) /.test(line)))
		throw new Error("The patch adds something other than regular files");
}
