import { expect, test } from "bun:test";
import { currentDurations, mergeDurations } from "./durations";
import committed from "./test-durations.json";
import manifest from "./test-manifest.json";

const [first, second] = manifest["backend:integration"] as [string, string];

test("newer timings win and the others are carried forward", () => {
	expect(mergeDurations({ [first]: 1, [second]: 2 }, { [second]: 5 })).toEqual({
		[first]: 1,
		[second]: 5,
	});
});

test("removed files and unusable values never reach the split", () => {
	expect(
		mergeDurations({ [first]: 3, "backend/removed.test.ts": 9 }, { [first]: "x", [second]: -1 }),
	).toEqual({ [first]: 3 });
	expect(mergeDurations(null, "text", undefined)).toEqual({});
});

test("resolved timings replace the committed ones, which are the fallback", () => {
	expect(currentDurations(JSON.stringify({ [first]: 7 }))).toEqual({ [first]: 7 });
	expect(currentDurations("")).toEqual(mergeDurations(committed));
});
