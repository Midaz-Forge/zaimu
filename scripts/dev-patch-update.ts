/**
 * Updates every workspace to the newest *patch* releases and commits the result, before the development stack starts
 * (`bun run dev:up`, see docs/development/dev-stack.md). Runs on the host, never in a container.
 *
 * - Only releases older than `cooldown` are considered, so a freshly published (possibly hijacked) version is not pulled in.
 * - Only dependency manifests and `bun.lock` are touched. If any of them already has uncommitted changes the step is
 *   skipped, so work in progress is never bundled into the commit; the commit is limited to the changed manifests.
 * - If the install or the commit hooks fail, the update is reverted and the stack starts on the versions already committed.
 */
import { dirname, resolve } from "node:path";

export const updater = "npm-check-updates@23.1.1";
export const cooldown = "7d";
/**
 * Dependencies pinned to a prerelease (`8.0.0-rc.40`) are never updated: with a prerelease current version the updater
 * also considers prerelease tags and can pick a lower one (`prisma` went to `8.0.0-rc.9-dev.79`), and release candidates
 * must move together anyway. Bump them by hand. The pattern matches any current version containing a prerelease tag.
 */
export const rejectedVersions = "/-/";
export const commitMessage = (target: string) =>
	`chore(deps): update dependencies to latest ${target} versions`;

export async function patchUpdate(root: string, target = process.env.DEV_UPDATE_TARGET ?? "patch") {
	const git = (...args: string[]) => {
		const result = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe", stdout: "pipe" });
		return {
			code: result.exitCode,
			err: result.stderr.toString().trim(),
			out: result.stdout.toString().trim(),
		};
	};
	const run = (...command: string[]) =>
		Bun.spawnSync(command, { cwd: root, stderr: "inherit", stdout: "inherit" }).exitCode;

	if (git("symbolic-ref", "-q", "HEAD").code !== 0)
		return console.warn("dependency update skipped: detached HEAD");
	const tracked = git("ls-files", "-z", "--", "*package.json").out.split("\0").filter(Boolean);
	const files = [...tracked.filter(path => !path.includes("node_modules/")), "bun.lock"];
	if (git("status", "--porcelain", "--", ...files).out !== "")
		return console.warn("dependency update skipped: a manifest or bun.lock has uncommitted changes");

	const revert = () => {
		git("restore", "--staged", "--", ...files);
		git("checkout", "--", ...files);
		run("bun", "install", "--frozen-lockfile");
	};

	console.log(`Checking for ${target} updates (releases older than ${cooldown})...`);
	// One updater per manifest, all at once: `--workspaces` would query the registry for one package.json at a time.
	// Output is buffered per manifest and printed in order so the logs do not interleave.
	const manifests = files.filter(path => path !== "bun.lock");
	const results = await Promise.all(
		manifests.map(async manifest => {
			const child = Bun.spawn(
				[
					"bunx",
					"--bun",
					updater,
					"--cwd",
					resolve(root, dirname(manifest)),
					"--target",
					target,
					"--cooldown",
					cooldown,
					"--rejectVersion",
					rejectedVersions,
					"--packageManager",
					"bun",
					"--upgrade",
				],
				{ cwd: root, stderr: "pipe", stdout: "pipe" },
			);
			const [out, err, code] = await Promise.all([
				new Response(child.stdout).text(),
				new Response(child.stderr).text(),
				child.exited,
			]);
			return { code, err, out };
		}),
	);
	for (const { err, out } of results) process.stdout.write(out + err);
	const update = results.some(({ code }) => code !== 0) ? 1 : 0;
	if (update !== 0) {
		revert();
		return console.warn("dependency update skipped: the updater failed");
	}
	const changed = git("diff", "--name-only", "--", ...files)
		.out.split("\n")
		.filter(Boolean);
	if (changed.length === 0) return console.log("Dependencies are already up to date.");

	if (run("bun", "install") !== 0) {
		revert();
		return console.warn("dependency update reverted: `bun install` failed");
	}
	const paths = [
		...new Set([...changed, ...git("diff", "--name-only", "--", "bun.lock").out.split("\n")]),
	].filter(Boolean);
	git("add", "--", ...paths);
	const message = commitMessage(target);
	const commit = Bun.spawnSync(
		["git", "-c", "commit.gpgsign=false", "commit", "-m", message, "--", ...paths],
		{
			cwd: root,
			stderr: "inherit",
			stdout: "inherit",
		},
	);
	if (commit.exitCode !== 0) {
		revert();
		return console.warn("dependency update reverted: the commit hooks rejected it");
	}
	console.log(`Committed ${git("rev-parse", "--short", "HEAD").out}: ${message}`);
}
