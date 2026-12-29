import { expect, test } from "bun:test";
import { alignedWindows, type ReadListing, readPosition } from "./aligned-windows";

interface Row {
	position: number;
	hash: string;
}
/** Listing with pages of `size` rows and an offset cursor. */
const listing =
	(positions: number[], size: number, calls: string[] = []): ReadListing<Row> =>
	async (from, to, next) => {
		calls.push(`${from}:${next}`);
		const offset = Number(next ?? 0);
		const range = positions.filter(position => position >= from && position <= to);
		return {
			next: range.length > offset + size ? String(offset + size) : null,
			rows: range.slice(offset, offset + size).map(position => ({ hash: `tx${position}`, position })),
		};
	};
async function run(reads: ReadListing<Row>[], from: number, to: number) {
	const windows: { rows: Row[]; through: number }[] = [];
	for await (const window of alignedWindows(reads, from, to)) windows.push(window);
	return windows;
}

test("a position is whole in one window and none is lost", async () => {
	const a = [1, 2, 2, 2, 5, 9];
	const b = [2, 2, 3, 4, 5, 5, 5, 5, 8];
	const windows = await run([listing(a, 2), listing(b, 3)], 0, 10);
	expect(windows.at(-1)!.through).toBe(10);
	const seen = new Set<number>();
	for (const window of windows)
		for (const position of new Set(window.rows.map(row => row.position))) {
			expect(seen.has(position)).toBe(false);
			seen.add(position);
			expect(window.rows.filter(row => row.position === position)).toHaveLength(
				[...a, ...b].filter(item => item === position).length,
			);
		}
	expect([...seen].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 8, 9]);
});

test("resuming after any window reads the rest", async () => {
	const positions = [1, 2, 2, 3, 3, 3, 7, 8];
	for (const { through } of await run([listing(positions, 2)], 0, 9)) {
		const rest = await run([listing(positions, 2)], through + 1, 9);
		expect(rest.flatMap(window => window.rows.map(row => row.position))).toEqual(
			positions.filter(position => position > through),
		);
	}
});

test("a listing read ahead is not requested again", async () => {
	const calls: string[] = [];
	await run([listing([1, 2, 3, 4, 5, 6], 2), listing([1], 5, calls)], 0, 10);
	expect(calls).toEqual(["0:null"]);
});

test("unordered or out of range rows are refused", async () => {
	const wrong = (positions: number[]) =>
		run([async () => ({ next: null, rows: positions.map(position => ({ hash: "", position })) })], 2, 5);
	for (const positions of [[4, 3], [1], [6]]) await expect(wrong(positions)).rejects.toThrow("inválida");
});

test("the cursor is a position", () => {
	expect(readPosition(null)).toBe(0);
	expect(readPosition("42")).toBe(42);
	for (const cursor of ["", "-1", "abc", "99999999999999999"]) expect(() => readPosition(cursor)).toThrow();
});
