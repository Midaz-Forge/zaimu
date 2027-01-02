import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isGraphAncestor, pendingDataInvariants } from "./graph";

const [a, b, c, side] = ["a", "b", "c", "d"].map(digit => digit.repeat(64)) as [
	string,
	string,
	string,
	string,
];
let directory: string;

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), "zaimu-graph-"));
	const edges: [name: string, from: string | null, to: string, invariants: string[]][] = [
		["1_baseline", null, a, ["baseline.v1"]],
		["2_data_a", a, a, ["data.a.v1"]],
		["3_schema", a, b, []],
		["4_data_b", b, b, ["data.b.v1"]],
		["5_schema", b, c, []],
		["6_side", a, side, []],
		["7_data_side", side, side, ["data.side.v1"]],
	];
	for (const [name, from, to, providedInvariants] of edges)
		await Bun.write(
			join(directory, name, "migration.json"),
			JSON.stringify({ from, providedInvariants, to }),
		);
});
afterAll(() => rm(directory, { force: true, recursive: true }));

test("data-only migrations on the hashes a database still has to cross are pending", async () => {
	expect(await pendingDataInvariants(directory, null, c, [])).toEqual(["data.a.v1", "data.b.v1"]);
	expect(await pendingDataInvariants(directory, a, c, ["data.a.v1"])).toEqual(["data.b.v1"]);
});

test("a data-only migration at the head is pending until its invariant is recorded", async () => {
	expect(await pendingDataInvariants(directory, b, b, [])).toEqual(["data.b.v1"]);
	expect(await pendingDataInvariants(directory, b, b, ["data.b.v1"])).toEqual([]);
});

test("hashes already left behind or off the route to the head are not requested", async () => {
	expect(await pendingDataInvariants(directory, c, c, [])).toEqual([]);
	expect(await pendingDataInvariants(directory, side, c, [])).toEqual([]);
});

test("ancestry follows the edges forward only", async () => {
	expect(await isGraphAncestor(directory, a, c)).toBe(true);
	expect(await isGraphAncestor(directory, c, c)).toBe(true);
	expect(await isGraphAncestor(directory, c, a)).toBe(false);
	expect(await isGraphAncestor(directory, side, c)).toBe(false);
	expect(await isGraphAncestor(directory, "not-a-hash", c)).toBe(false);
});
