/**
 * Updates every workspace to the newest *patch* releases and commits the result, before the development stack starts
 * (`bun run dev:up`, see docs/development/dev-stack.md). Runs on the host, never in a container.
 *
 * - Only releases older than `cooldown` are considered, so a freshly published (possibly hijacked) version is not pulled in.
 * - Only dependency manifests and `bun.lock` are touched. If any of them already has uncommitted changes the step is
 *   skipped, so work in progress is never bundled into the commit; the commit is limited to the changed manifests.
 * - Packages listed together in `dependency-groups.txt` are kept on one version (`alignGroups`).
 * - Patches in `patchedDependencies` follow their package: when the update moves a patched package to another version,
 *   the old patch is re-applied (with fuzz) to the new release and committed under the new version (`rebasePatches`).
 * - If the install, a patch rebase or the commit hooks fail, the update is reverted and the stack starts on the versions already committed.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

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

const exactVersion = (range: string) => range.replace(/^[\^~=v]+/, "");

const dependencyFields = ["dependencies", "devDependencies", "optionalDependencies"];

/**
 * Applies `dependency-groups.txt`: in every manifest holding a group's anchor, each other member is set to the anchor's
 * version, so packages that only work together never drift apart. Returns the manifests it changed.
 */
export function alignGroups(root: string, manifests: string[]): string[] {
	const groups = readFileSync(join(root, "scripts/dependency-groups.txt"), "utf8")
		.split("\n")
		.map(line => line.trim())
		.filter(line => line && !line.startsWith("#"))
		.map(line => line.split(/\s+/));
	const changed: string[] = [];
	for (const path of manifests) {
		const file = join(root, path);
		const json = JSON.parse(readFileSync(file, "utf8"));
		let touched = false;
		for (const [anchor, ...members] of groups) {
			const field = dependencyFields.find(name => json[name]?.[anchor as string]);
			if (!field || !anchor) continue;
			const version = exactVersion(json[field][anchor]);
			for (const member of members)
				for (const name of dependencyFields)
					if (json[name]?.[member] !== undefined && json[name][member] !== version) {
						json[name][member] = version;
						touched = true;
					}
		}
		if (touched) {
			writeFileSync(file, `${JSON.stringify(json, null, "\t")}\n`);
			changed.push(path);
		}
	}
	return changed;
}

// ANSI colours only on a terminal, and never when NO_COLOR is set (https://no-color.org).
const colour = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number, text: string) => (colour ? `\x1b[${code}m${text}\x1b[0m` : text);
const dim = (text: string) => paint(2, text);
const bold = (text: string) => paint(1, text);

interface Versions {
	name: string;
	versions: Map<string, string>;
}

/** Name and declared version of every dependency, per manifest. */
function readVersions(root: string, manifests: string[]): Versions[] {
	return manifests.map(path => {
		const json = JSON.parse(readFileSync(join(root, path), "utf8"));
		const versions = new Map<string, string>();
		for (const field of [...dependencyFields, "peerDependencies"])
			for (const [name, version] of Object.entries<string>(json[field] ?? {}))
				versions.set(name, version);
		return { name: json.name ?? path, versions };
	});
}

/** One block per package that changed, separated by a rule; nothing is printed when nothing changed. */
export function printChangelog(before: Versions[], after: Versions[]) {
	const blocks = after.flatMap(({ name, versions }, index) => {
		const rows = [...versions]
			.filter(([dependency, version]) => before[index]?.versions.get(dependency) !== version)
			.map(([dependency, version]) => [
				dependency,
				before[index]?.versions.get(dependency) ?? "-",
				version,
			]);
		return rows.length > 0 ? [{ name, rows }] : [];
	});
	if (blocks.length === 0) return;
	const width = Math.max(
		...blocks.flatMap(({ rows }) => rows.map(([dependency]) => dependency?.length ?? 0)),
	);
	console.log(`\n${bold("Changelog")}`);
	for (const { name, rows } of blocks) {
		console.log(paint(36, `── ${bold(name)} ${"─".repeat(Math.max(3, 40 - name.length))}`));
		for (const [dependency, from, to] of rows)
			console.log(
				`  ${(dependency ?? "").padEnd(width)}  ${paint(31, from)} ${dim("→")} ${paint(32, to)}`,
			);
	}
	console.log("");
}

const manifestSections = ["dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta"];

/**
 * The package.json keys a patch removes, when the patch does nothing else (bun's own `.bun-tag-*` marker aside). Upstream
 * reorders and renumbers manifests between releases, so a textual hunk rarely survives; the removed keys always do.
 */
function removedManifestKeys(patch: string): string[] | undefined {
	const files = [...patch.matchAll(/^diff --git a\/(\S+) b\//gm)].map(match => match[1] as string);
	if (!files.some(file => file === "package.json")) return;
	if (!files.every(file => file === "package.json" || /(^|\/)\.bun-tag-/.test(file))) return;
	// Entries of a manifest section sit at four spaces; nested values (`"optional": true`) are deeper.
	return [...patch.matchAll(/^- {4}"([^"]+)":/gm)].map(match => match[1] as string);
}

/**
 * Moves every `patchedDependencies` entry to the version its package now has in the workspace manifests. Returns an error
 * message, or `undefined` when all patches were carried over (or none needed to move).
 */
export function rebasePatches(root: string, manifests: string[]): string | undefined {
	const run = (command: string[]) => Bun.spawnSync(command, { cwd: root, stderr: "pipe", stdout: "pipe" });
	const rootManifest = join(root, "package.json");
	const manifest = JSON.parse(readFileSync(rootManifest, "utf8")) as {
		patchedDependencies?: Record<string, string>;
	};
	const patched = manifest.patchedDependencies ?? {};
	const pinned = (name: string) => {
		for (const path of manifests) {
			const json = JSON.parse(readFileSync(join(root, path), "utf8"));
			for (const field of ["dependencies", "devDependencies", "optionalDependencies"])
				if (json[field]?.[name]) return exactVersion(json[field][name]);
		}
	};

	for (const [key, file] of Object.entries(patched)) {
		const at = key.lastIndexOf("@");
		const name = key.slice(0, at);
		const next = pinned(name);
		if (!next || next === key.slice(at + 1)) continue;

		const edit = run(["bun", "patch", `${name}@${next}`]);
		const folder = /node_modules\/\S+/.exec(edit.stdout.toString())?.[0];
		if (edit.exitCode !== 0 || !folder)
			return `bun patch ${name}@${next} failed: ${edit.stderr.toString().trim()}`;
		const old = readFileSync(resolve(root, file), "utf8");
		const removed = removedManifestKeys(old);
		if (removed) {
			const path = join(root, folder, "package.json");
			const json = JSON.parse(readFileSync(path, "utf8"));
			for (const section of manifestSections)
				for (const dependency of removed) delete json[section]?.[dependency];
			writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
		} else {
			// Not a manifest patch: re-apply it with fuzz, its context naming sibling packages at the new version.
			const scratch = mkdtempSync(join(tmpdir(), "patch-rebase-"));
			const moved = join(scratch, "moved.patch");
			writeFileSync(moved, old.replaceAll(key.slice(at + 1), next));
			const apply = run([
				"patch",
				"-p1",
				"-F3",
				"--no-backup-if-mismatch",
				"-d",
				join(root, folder),
				"-i",
				moved,
			]);
			rmSync(scratch, { force: true, recursive: true });
			if (apply.exitCode !== 0)
				return `${file} no longer applies to ${name}@${next}: ${apply.stdout.toString().trim()}`;
		}
		const commit = run(["bun", "patch", "--commit", folder]);
		if (commit.exitCode !== 0)
			return `bun patch --commit ${folder} failed: ${commit.stderr.toString().trim()}`;

		// `--commit` adds the new entry; the old one and its file are obsolete.
		const after = JSON.parse(readFileSync(rootManifest, "utf8"));
		delete after.patchedDependencies[key];
		writeFileSync(rootManifest, `${JSON.stringify(after, null, "\t")}\n`);
		if (existsSync(join(root, file))) rmSync(join(root, file));
		console.log(`Rebased ${file} onto ${name}@${next}`);
	}
}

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
		git("restore", "--staged", "--worktree", "--source=HEAD", "--", ...files, "patches");
		git("clean", "-fdq", "--", "patches");
		run("bun", "install", "--frozen-lockfile");
	};

	console.log(`Checking for ${target} updates (releases older than ${cooldown})...`);
	// One updater per manifest, all at once: `--workspaces` would query the registry for one package.json at a time.
	// Its own report is discarded (shown only on failure); the changelog below is built from the manifests' diff.
	const manifests = files.filter(path => path !== "bun.lock");
	const before = readVersions(root, manifests);
	for (const { name } of before) console.log(dim(`Upgrading ${name}...`));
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
	const failed = results.filter(({ code }) => code !== 0);
	if (failed.length > 0) {
		for (const { err, out } of failed) process.stderr.write(out + err);
		revert();
		return console.warn("dependency update skipped: the updater failed");
	}
	alignGroups(root, manifests);
	const changed = git("diff", "--name-only", "--", ...files)
		.out.split("\n")
		.filter(Boolean);
	if (changed.length === 0) return console.log("Dependencies are already up to date.");

	if (run("bun", "install") !== 0) {
		revert();
		return console.warn("dependency update reverted: `bun install` failed");
	}
	const rebase = rebasePatches(root, manifests);
	if (rebase) {
		revert();
		return console.warn(`dependency update reverted: ${rebase}`);
	}
	const paths = [
		...new Set([
			...changed,
			...git("diff", "--name-only", "--", "bun.lock", "package.json", "patches").out.split("\n"),
			...git("ls-files", "--others", "--exclude-standard", "--", "patches").out.split("\n"),
		]),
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
	printChangelog(before, readVersions(root, manifests));
}
