#!/usr/bin/env bun
/**
 * Refreshes scripts/testing/test-durations.json, which balances the CI shards, from the logs of a nightly run.
 *
 * Usage: bun run test:durations [run-id]   (default: the latest successful nightly run; read-only on GitHub)
 */
import { join } from "node:path";
import durations from "./testing/test-durations.json";
import manifest from "./testing/test-manifest.json";

async function gh(...args: string[]) {
	const process = Bun.spawn(["gh", ...args], { stderr: "inherit", stdout: "pipe" });
	const output = await new Response(process.stdout).text();
	if (await process.exited) throw new Error(`gh ${args.join(" ")} failed`);
	return output.trim();
}

const run =
	process.argv[2] ??
	(await gh(
		...["run", "list", "--workflow", "nightly.yml", "--status", "success", "--limit", "1"],
		...["--json", "databaseId", "--jq", ".[0].databaseId"],
	));
if (!/^\d+$/.test(run)) throw new Error(`Invalid run id "${run}"`);
const jobs = await gh(
	...["api", "--paginate", `repos/{owner}/{repo}/actions/runs/${run}/jobs?per_page=100`, "--jq"],
	'.jobs[] | select(.name | test("\\\\((integration|e2e) tests")) | .id',
);
const logs = await Promise.all(
	jobs
		.split("\n")
		.filter(Boolean)
		.map(id => gh("api", "--allow-escape-sequences", `repos/{owner}/{repo}/actions/jobs/${id}/logs`)),
);
const recorded = Object.fromEntries(
	logs.flatMap(log =>
		[...log.matchAll(/Suite duration: (\S+) ([\d.]+)s/g)].map(match => [match[1]!, Number(match[2])]),
	),
);
if (!Object.keys(recorded).length) throw new Error(`Run ${run} recorded no test durations`);
const classified = new Set(Object.values(manifest).flat());
const merged = Object.entries({ ...durations, ...recorded })
	.filter(([file]) => classified.has(file))
	.sort(([a], [b]) => (a < b ? -1 : 1));
await Bun.write(
	join(import.meta.dir, "testing/test-durations.json"),
	`${JSON.stringify(Object.fromEntries(merged), null, "\t")}\n`,
);
console.log(`Recorded ${Object.keys(recorded).length} durations from run ${run}.`);
