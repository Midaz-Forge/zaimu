import { readdir } from "node:fs/promises";
import { join } from "node:path";

interface Manifest {
	from: string | null;
	providedInvariants?: string[];
	to: string;
}

async function readManifests(directory: string): Promise<Manifest[]> {
	const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
		if (error.code === "ENOENT") return [];
		throw error;
	});
	return Promise.all(
		entries
			.filter(entry => entry.isDirectory() && entry.name !== "refs")
			.map(entry => Bun.file(join(directory, entry.name, "migration.json")).json()),
	);
}

/** Every node reachable from `start`, itself included, following edges from `source` to `destination`. */
function reachableNodes(
	manifests: Manifest[],
	start: string | null,
	source: "from" | "to",
	destination: "from" | "to",
) {
	const edges = Map.groupBy(manifests, manifest => manifest[source]);
	const seen = new Set([start]);
	// A Set iterates over the nodes added while it is being walked.
	for (const node of seen) for (const manifest of edges.get(node) ?? []) seen.add(manifest[destination]);
	return seen;
}

export async function isGraphAncestor(directory: string, hash: string, target: string) {
	if (!/^[a-f0-9]{64}$/.test(hash)) return false;
	return reachableNodes(await readManifests(directory), hash, "from", "to").has(target);
}

/**
 * Invariants of the data-only migrations (edges from a hash to itself) still ahead of a database at `current`
 * (null when empty) on its way to `target`. `db migrate` takes the shortest path, so it skips these edges on
 * every hash it crosses unless the target ref names their invariants.
 */
export async function pendingDataInvariants(
	directory: string,
	current: string | null,
	target: string,
	applied: readonly string[],
) {
	const manifests = await readManifests(directory);
	const ahead = reachableNodes(manifests, current, "from", "to");
	const leadsToTarget = reachableNodes(manifests, target, "to", "from");
	const pending = new Set(
		manifests
			.filter(({ from, to }) => from === to && ahead.has(to) && leadsToTarget.has(to))
			.flatMap(manifest => manifest.providedInvariants ?? []),
	);
	for (const invariant of applied) pending.delete(invariant);
	return [...pending].sort();
}

/** Explicit migration action only; no dependency installation, application imports or source mutation. */
