import { expect, test } from "bun:test";
import { contentProblems, pathProblems } from "./fix-check";

test("a fix may change application code and tests", () => {
	expect(
		pathProblems([
			"backend/src/modules/a/A.ts",
			"backend/src/modules/a/tests/a.e2e.test.ts",
			"packages/finance/src/index.ts",
			"scripts/testing/test-manifest.json",
		]),
	).toEqual([]);
});

test.each([
	".github/workflows/ci.yml",
	"scripts/fix-ci.ts",
	"backend/package.json",
	"backend/.env",
	"backend/dev.enc.env",
	"frontend/vite.config.ts",
	"frontend/tests/performance/budgets.ts",
	"frontend/src/routeTree.gen.ts",
	"packages/sql/migrations/app/1/migration.ts",
	"packages/sql/tsconfig.json",
	"backend/generated/prisma/client.ts",
])("a fix may not change %s", path => {
	expect(pathProblems([path])).toHaveLength(1);
});

test("a fix may not weaken what checks the code", () => {
	const path = "backend/src/a.test.ts";
	const before = 'test("a", () => { expect(1).toBe(1); });';
	expect(contentProblems([{ after: before.replace("1).toBe(1", "2).toBe(2"), before, path }])).toEqual([]);
	expect(contentProblems([{ after: before, path }])).toEqual([]);
	expect(contentProblems([{ after: before.replace("test(", "test.skip("), before, path }])).toHaveLength(1);
	expect(contentProblems([{ after: before.replace("expect(1).toBe(1);", ""), before, path }])).toHaveLength(
		1,
	);
	expect(contentProblems([{ before, path }])).toHaveLength(2);
	expect(
		contentProblems([{ after: "// @ts-ignore\nx();", before: "x();", path: "backend/src/a.ts" }]),
	).toHaveLength(1);
});
