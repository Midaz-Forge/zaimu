import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function gh(...args: string[]) {
	const process = Bun.spawn(["gh", ...args], { stderr: "inherit", stdout: "pipe", timeout: 30_000 });
	const output = await new Response(process.stdout).text();
	if (await process.exited) throw new Error(`gh ${args[0]} ${args[1]} failed`);
	return output.trim();
}

/**
 * Runs that published test timings, newest first. Only artifacts of this repository's own `main`: a fork may also name its
 * branch `main`.
 */
export async function durationRuns(limit: number) {
	const runs = await gh(
		...["api", "repos/{owner}/{repo}/actions/artifacts?name=test-durations&per_page=100", "--jq"],
		`[.artifacts[] | select((.expired | not) and .workflow_run.head_branch == "main"
			and .workflow_run.head_repository_id == .workflow_run.repository_id)]
			| sort_by(.created_at) | reverse | .[].workflow_run.id`,
	);
	return [...new Set(runs.split("\n").filter(Boolean))].slice(0, limit);
}

export async function downloadDurations(run: string): Promise<unknown> {
	const directory = await mkdtemp(join(tmpdir(), "zaimu-durations-"));
	try {
		await gh("run", "download", run, "--name", "test-durations", "--dir", directory);
		return await Bun.file(join(directory, "test-durations.json")).json();
	} finally {
		await rm(directory, { force: true, recursive: true });
	}
}
