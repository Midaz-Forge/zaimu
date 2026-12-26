import committed from "./test-durations.json";
import manifest from "./test-manifest.json";

export const MANIFEST_PATH = "scripts/testing/test-manifest.json";

/** Seconds per test file, by repository path. */
export type Durations = Record<string, number>;

/** Later sources win. Unclassified (moved or removed) files and unusable values are dropped. */
export function mergeDurations(...sources: unknown[]): Durations {
	const classified = new Set<string>(Object.values(manifest).flat());
	const entries = sources.flatMap(source =>
		typeof source === "object" && source !== null ? Object.entries(source) : [],
	);
	const valid = entries.filter(
		([file, seconds]) => classified.has(file) && Number.isFinite(seconds) && seconds > 0,
	);
	return Object.fromEntries([...new Map(valid)].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The timings this run balances with: the ones CI detection resolved (TEST_DURATIONS), else the committed ones. */
export function currentDurations(resolved = process.env.TEST_DURATIONS) {
	return resolved ? mergeDurations(JSON.parse(resolved)) : mergeDurations(committed);
}
