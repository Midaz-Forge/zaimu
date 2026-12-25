import { expect, test } from "bun:test";
import { parseShard, shardCount, splitIntoShards } from "./shards";
import durations from "./test-durations.json";
import manifest from "./test-manifest.json";

const files = manifest["backend:integration"];

test("every file runs in exactly one shard, whatever the count", () => {
	for (const count of [1, 2, 3, 7, files.length]) {
		const shards = splitIntoShards(files, durations, count);
		expect(shards).toHaveLength(count);
		expect(shards.every(shard => shard.length > 0)).toBe(true);
		expect(shards.flat().sort()).toEqual([...files].sort());
	}
});

test("shards are balanced by duration, not by file count", () => {
	const recorded = { a: 90, b: 30, c: 30, d: 30 };
	expect(splitIntoShards(["a", "b", "c", "d"], recorded, 2)).toEqual([["a"], ["b", "c", "d"]]);
});

test("the shard count follows the total duration", () => {
	expect(shardCount(["a", "b"], { a: 100, b: 50 }, 150)).toBe(1);
	expect(shardCount(["a", "b"], { a: 100, b: 51 }, 150)).toBe(2);
	// Unrecorded files weigh the median, and there are never more shards than files.
	expect(shardCount(["a", "b", "c"], { a: 100 }, 150)).toBe(2);
	expect(shardCount(["a"], { a: 1000 }, 150)).toBe(1);
	expect(shardCount(["a", "b"], {}, 150)).toBe(1);
});

test("shard arguments are validated", () => {
	expect(parseShard("2/3")).toEqual({ count: 3, number: 2 });
	for (const value of ["0/3", "4/3", "1", "a/b", "1/0", ""])
		expect(() => parseShard(value)).toThrow("Invalid shard");
});
