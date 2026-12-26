import { dirname } from "node:path";
import ts from "typescript";
import { MANIFEST_PATH } from "./durations";

export type Manifest = Record<string, string[]>;
const TEST_FILE = /\.(test|spec)\.ts$/;

const printer = ts.createPrinter({ removeComments: true });

/** The code of every test, independent of formatting and of the `describe` blocks around it. */
export function testInventory(source: string) {
	const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
	const code = (node: ts.Node) =>
		printer
			.printNode(ts.EmitHint.Unspecified, node, file)
			.replace(/\s+/g, "")
			.replace(/,([)\]}])/g, "$1");
	const root = (node: ts.Expression): string => {
		if (ts.isIdentifier(node)) return node.text;
		if (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node)) return root(node.expression);
		return "";
	};
	const isTest = (node: ts.Node): boolean =>
		(ts.isCallExpression(node) && ["describe", "it", "test"].includes(root(node))) ||
		(ts.forEachChild(node, child => isTest(child) || undefined) ?? false);
	const tests: string[] = [];
	const visit = (statement: ts.Statement) => {
		if (!isTest(statement)) return;
		const call = ts.isExpressionStatement(statement) ? statement.expression : undefined;
		// Only a plain `describe` is transparent: a skipped, conditional or generated group is compared as a whole.
		if (call && ts.isCallExpression(call) && call.expression.getText(file) === "describe") {
			const body = call.arguments.at(-1);
			if (
				body &&
				(ts.isArrowFunction(body) || ts.isFunctionExpression(body)) &&
				ts.isBlock(body.body)
			) {
				body.body.statements.forEach(visit);
				return;
			}
		}
		tests.push(code(statement));
	};
	file.statements.forEach(visit);
	return tests;
}

interface Split {
	after: Record<string, string>;
	baseManifest: Manifest;
	baseSource: string;
	/** Every path that differs from the base commit; `created` marks the ones that did not exist. */
	changes: { created: boolean; path: string }[];
	manifest: Manifest;
	original: string;
}

/** Problems that make a change anything other than the same tests moved into several files. */
export function splitProblems({ after, baseManifest, baseSource, changes, manifest, original }: Split) {
	const problems: string[] = [];
	const folder = dirname(original);
	for (const { created, path } of changes)
		if (path !== original && path !== MANIFEST_PATH)
			if (!created || dirname(path) !== folder || !path.endsWith(".ts"))
				problems.push(
					`${path}: only new .ts files in ${folder} may be added; nothing else may change.`,
				);

	const testFiles = Object.keys(after).filter(path => TEST_FILE.test(path));
	const inventories = testFiles.map(path => ({ path, tests: testInventory(after[path]!) }));
	if (testFiles.length < 2) problems.push("The tests are still in a single file.");
	for (const { path, tests } of inventories) if (!tests.length) problems.push(`${path}: has no tests.`);

	const remaining = inventories.flatMap(({ path, tests }) => tests.map(test => ({ path, test })));
	for (const test of testInventory(baseSource)) {
		const index = remaining.findIndex(candidate => candidate.test === test);
		if (index === -1) problems.push(`Missing or modified test: ${test.slice(0, 160)}`);
		else remaining.splice(index, 1);
	}
	for (const { path, test } of remaining)
		problems.push(`${path}: test that is not in the original: ${test.slice(0, 160)}`);

	const suite = Object.keys(baseManifest).find(key => baseManifest[key]!.includes(original));
	const expected = Object.fromEntries(
		Object.entries(baseManifest).map(([key, paths]) => [
			key,
			key === suite ? [...paths.filter(path => path !== original), ...testFiles] : paths,
		]),
	);
	const sorted = (value: Manifest) =>
		JSON.stringify(Object.entries(value).map(([key, paths]) => [key, [...paths].sort()]));
	if (sorted(expected) !== sorted(manifest))
		problems.push(
			`${MANIFEST_PATH}: "${suite}" must list exactly the resulting test files, and nothing else may change.`,
		);
	return problems;
}
