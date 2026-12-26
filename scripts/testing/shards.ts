import type { Durations } from "./durations";

/** Seconds a shard's test files should take: just below the browser scenarios, the next longest CI job. */
export const SHARD_TARGET_SECONDS = 150;

/** A file cannot be split between shards: past half a shard, CI warns that it should become several files. */
export const SLOW_FILE_SECONDS = SHARD_TARGET_SECONDS / 2;

/** Measured files over the limit, slowest first. */
export function slowFiles(durations: Durations, limit = SLOW_FILE_SECONDS) {
	return Object.entries(durations)
		.filter(([, seconds]) => seconds > limit)
		.sort(([, a], [, b]) => b - a);
}

/**
 * Files over the limit in two different measurements, slowest first. `history` is newest first; a run that did not execute a file
 * carries its old value forward, so an identical value is the same measurement and confirms nothing.
 */
export function confirmedSlowFiles(history: Durations[], limit?: number) {
	const [newest = {}, ...older] = history;
	return slowFiles(newest, limit).flatMap(([file, seconds]) => {
		const previous = older
			.map(durations => durations[file])
			.find(value => value !== undefined && value !== seconds);
		return previous !== undefined && slowFiles({ [file]: previous }, limit).length ? [file] : [];
	});
}

/** Files without a recorded duration weigh the median of the recorded ones (1 second when there are none). */
function weigh(files: string[], durations: Durations) {
	const known = files.flatMap(file => durations[file] ?? []).sort((a, b) => a - b);
	const fallback = known[Math.floor(known.length / 2)] ?? 1;
	return files.map(file => durations[file] ?? fallback);
}

/**
 * How many shards keep each one near the target, never more than there are files. A file slower than the target
 * already sets how long the tests take, so the others are only spread until they match it.
 */
export function shardCount(files: string[], durations: Durations, target = SHARD_TARGET_SECONDS) {
	const weights = weigh(files, durations);
	const total = weights.reduce((sum, seconds) => sum + seconds, 0);
	return Math.max(1, Math.min(files.length, Math.ceil(total / Math.max(target, ...weights))));
}

/** Longest file first into the least loaded shard. Deterministic, so every job computes the same split. */
export function splitIntoShards(files: string[], durations: Durations, count: number) {
	const weights = weigh(files, durations);
	const shards = Array.from({ length: count }, () => ({ indexes: [] as number[], seconds: 0 }));
	const order = files.map((_, index) => index).sort((a, b) => weights[b]! - weights[a]! || a - b);
	for (const index of order) {
		const shard = shards.reduce((least, next) => (next.seconds < least.seconds ? next : least));
		shard.indexes.push(index);
		shard.seconds += weights[index]!;
	}
	return shards.map(({ indexes }) => indexes.sort((a, b) => a - b).map(index => files[index]!));
}

/** Parses `2/3` into its shard number and total. */
export function parseShard(value: string) {
	const match = value.match(/^([1-9]\d*)\/([1-9]\d*)$/);
	const [number, count] = [Number(match?.[1]), Number(match?.[2])];
	if (!match || number > count) throw new Error(`Invalid shard "${value}": use <number>/<count>`);
	return { count, number };
}
