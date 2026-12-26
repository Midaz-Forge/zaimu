#!/usr/bin/env bun
/**
 * Deletes superseded GitHub Actions caches, so old copies never push useful ones out of the repository's 10 GB.
 *
 *   bun run ci:caches            list what would be deleted
 *   bun run ci:caches --apply    delete it (.github/workflows/prune-caches.yml runs this after each nightly run)
 *
 * Kept: the newest cache of each family (its key without versions and hashes) per branch or open pull request.
 * Deleted: older ones, and every cache of a closed pull request or deleted branch, which no run can restore.
 *
 * Environment: GH_TOKEN and GITHUB_REPOSITORY, which Actions sets; locally both come from `gh`.
 * Runs without installed dependencies: import only runtime modules and repository files.
 */
export interface Cache {
	created_at: string;
	id: number;
	key: string;
	ref: string;
	size_in_bytes: number;
	version: string;
}

// A hexadecimal hash, a base64 SHA-1 (setup-bun) or a version number. Keys without one are their own family.
const REVISION = /-(?:[\da-f]{8,}|[\w+/]{27}=|v?\d+(?:\.\d+)*)$/;

export function familyOf(key: string) {
	let family = key.replace(/^v\d+-/, "");
	while (REVISION.test(family)) family = family.replace(REVISION, "");
	return family;
}

export function superseded(caches: Cache[], liveRefs: Set<string>) {
	const kept = new Set<string>();
	return caches
		.toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)
		.filter(cache => {
			if (!liveRefs.has(cache.ref)) return true;
			// `version` hashes the cached paths: it tells apart systems whose keys do not name them.
			const group = JSON.stringify([cache.ref, cache.version, familyOf(cache.key)]);
			if (kept.has(group)) return true;
			kept.add(group);
			return false;
		});
}

function gh(...args: string[]) {
	const { exitCode, stderr, stdout } = Bun.spawnSync(["gh", ...args]);
	if (exitCode) throw new Error(stderr.toString());
	return stdout.toString().trim();
}

async function main(apply: boolean) {
	const token = process.env.GH_TOKEN || gh("auth", "token");
	const repository =
		process.env.GITHUB_REPOSITORY ||
		gh("repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner");
	const base = `${process.env.GITHUB_API_URL || "https://api.github.com"}/repos/${repository}`;

	async function request(path: string, method = "GET") {
		const response = await fetch(`${base}/${path}`, {
			headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
			method,
			signal: AbortSignal.timeout(30_000),
		});
		// Already evicted or deleted by someone else.
		if (!response.ok && !(method === "DELETE" && response.status === 404))
			throw new Error(`${method} ${path} failed (${response.status})`);
		return response;
	}
	async function list<T>(path: string, items: (body: unknown) => T[]) {
		const all: T[] = [];
		for (let page = 1; ; page++) {
			const response = await request(
				`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
			);
			const found = items(await response.json());
			all.push(...found);
			if (found.length < 100) return all;
		}
	}

	// Caches first: a branch or pull request opened in between is then in the lists of live ones.
	const caches = await list("actions/caches", body => (body as { actions_caches: Cache[] }).actions_caches);
	const [branches, pulls] = await Promise.all([
		list("branches", body => body as { name: string }[]),
		list("pulls?state=open", body => body as { number: number }[]),
	]);
	const liveRefs = new Set([
		...branches.map(({ name }) => `refs/heads/${name}`),
		...pulls.map(({ number }) => `refs/pull/${number}/merge`),
	]);

	const old = superseded(caches, liveRefs);
	const mib = (items: Cache[]) =>
		`${Math.round(items.reduce((sum, item) => sum + item.size_in_bytes, 0) / 2 ** 20)} MiB`;
	for (const cache of old) console.log(`${mib([cache]).padStart(9)}  ${cache.ref}  ${cache.key}`);
	if (apply)
		// A few at a time: GitHub throttles bursts of writes.
		for (let start = 0; start < old.length; start += 5)
			await Promise.all(
				old.slice(start, start + 5).map(({ id }) => request(`actions/caches/${id}`, "DELETE")),
			);
	console.log(
		`${apply ? "Deleted" : "Would delete"} ${old.length} of ${caches.length} caches (${mib(old)} of ${mib(caches)})`,
	);
}

if (import.meta.main) await main(process.argv.includes("--apply"));
