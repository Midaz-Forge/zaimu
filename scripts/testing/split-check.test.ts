import { expect, test } from "bun:test";
import { confirmedSlowFiles } from "./shards";
import { splitProblems, testInventory } from "./split-check";
import manifest from "./test-manifest.json";

const folder = "backend/src/modules/a/tests";
const original = `${folder}/a.integration.test.ts`;
const moved = `${folder}/a-writes.integration.test.ts`;
const one = 'test("one", async () => {\n\texpect(await read({ id: 1 })).toBe(1);\n});\n';
const two = 'test("two", () => {\n\texpect(2).toBe(2);\n});\n';
const base = {
	after: { [moved]: two, [original]: one },
	baseManifest: { "backend:integration": [original, "other.test.ts"], "backend:unit": ["unit.test.ts"] },
	baseSource: `describe("a", () => {\n${one}${two}});\n`,
	changes: [
		{ created: false, path: original },
		{ created: true, path: moved },
		{ created: false, path: "scripts/testing/test-manifest.json" },
	],
	manifest: {
		"backend:integration": [original, moved, "other.test.ts"],
		"backend:unit": ["unit.test.ts"],
	},
	original,
};

test("the same tests in several files are accepted, whatever the formatting and grouping", () => {
	expect(splitProblems(base)).toEqual([]);
	const reformatted =
		'// moved\ndescribe("writes", () => { test("two", () => { expect(2,).toBe(2); }); });';
	expect(splitProblems({ ...base, after: { ...base.after, [moved]: reformatted } })).toEqual([]);
});

test("lost, weakened, skipped and invented tests are rejected", () => {
	for (const [content, problem] of [
		["", "Missing or modified test"],
		[two.replace("toBe(2)", "toBeDefined()"), "Missing or modified test"],
		[two.replace("test(", "test.skip("), "Missing or modified test"],
		[`describe.skip("x", () => {${two}});`, "Missing or modified test"],
		[two + one, "not in the original"],
	] as const)
		expect(splitProblems({ ...base, after: { ...base.after, [moved]: content } }).join()).toContain(
			problem,
		);
});

test("nothing outside the split may change", () => {
	for (const change of [
		{ created: false, path: `${folder}/../domain/A.ts` },
		{ created: false, path: `${folder}/b.integration.test.ts` },
		{ created: true, path: ".github/workflows/x.yml" },
		{ created: true, path: `${folder}/run.sh` },
	])
		expect(splitProblems({ ...base, changes: [...base.changes, change] })).toHaveLength(1);
	expect(splitProblems({ ...base, manifest: { ...base.manifest, "backend:unit": [] } }).join()).toContain(
		"must list exactly",
	);
	expect(splitProblems({ ...base, after: { [original]: one + two } }).join()).toContain("single file");
});

test("every classified integration and E2E file has an inventory", async () => {
	const files = Object.entries(manifest).flatMap(([key, paths]) =>
		/:(integration|e2e)$/.test(key) ? paths : [],
	);
	for (const file of files)
		expect(testInventory(await Bun.file(`${import.meta.dir}/../../${file}`).text())).not.toBeEmpty();
});

test("a file is confirmed slow by two different measurements only", () => {
	expect(
		confirmedSlowFiles(
			[
				{ a: 90, b: 80 },
				{ a: 95, b: 40 },
			],
			75,
		),
	).toEqual(["a"]);
	// Carried forward: still the same single measurement, until an older different one is found.
	expect(confirmedSlowFiles([{ a: 90 }, { a: 90 }], 75)).toEqual([]);
	expect(confirmedSlowFiles([{ a: 90 }, { a: 90 }, { a: 80 }], 75)).toEqual(["a"]);
	expect(confirmedSlowFiles([{ a: 90 }], 75)).toEqual([]);
	expect(confirmedSlowFiles([{ a: 60 }, { a: 90 }], 75)).toEqual([]);
});
