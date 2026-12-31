/** The pull requests the automatic CI fix (scripts/fix-ci.ts) opened, and may act on. */

export const FIX_BRANCH_PREFIX = "fix-ci/";

interface Listed {
	author: { login: string } | string;
	headRefName: string;
	isCrossRepository: boolean;
}

/** Only the fix's own pull requests: same repository, a bot's, on a fix branch. */
export function fixPulls<T extends Listed>(pulls: T[]) {
	return pulls.filter(pull => {
		const login = typeof pull.author === "string" ? pull.author : pull.author.login;
		return (
			!pull.isCrossRepository &&
			login.endsWith("[bot]") &&
			pull.headRefName.startsWith(FIX_BRANCH_PREFIX)
		);
	});
}

/** The failed jobs listed in a fix's pull request body or comment; empty when the message is not one. */
export function failedJobsOf(body: string) {
	const lines = body.split("\n").map(line => line.trim());
	const start = lines.indexOf("Failed jobs:");
	if (start < 0) return [];
	const jobs: string[] = [];
	for (const line of lines.slice(start + 1)) {
		const match = /^- \[([^\]]+)\]\([^)]+\)$/.exec(line);
		if (!match) break;
		jobs.push(match[1]!);
	}
	return jobs;
}

/** Shards are renumbered when timings change, so only the base job name is compared. */
const baseJob = (name: string) => name.replace(/ \d+\/\d+\)$/, ")");

export interface RunJob {
	conclusion: string | null;
	name: string;
}

/**
 * Whether every job that failed for the fix ran and passed in a later run. A job that did not run at all, or was skipped
 * because the push did not affect its package, proves nothing: the failure may still be there.
 */
export function fixedIn(jobs: RunJob[], failed: string[]) {
	if (!failed.length) return false;
	return failed.every(name => {
		const matching = jobs.filter(job => baseJob(job.name) === baseJob(name));
		return matching.length > 0 && matching.every(job => job.conclusion === "success");
	});
}
