/** What an automatic CI fix may change: application code and tests, never what decides whether CI passes. */

const ALLOWED = /^(backend|frontend|packages|shared)\//;
const TEST_FILE = /(\.(test|spec)\.tsx?$)|(\/tests?\/)/;
const FORBIDDEN: [RegExp, string][] = [
	[/(^|\/)\.[^/]+(\/|$)/, "hidden files and folders"],
	[/\.(enc|dec)\.[^/]+$/, "secrets"],
	[
		/(^|\/)(package\.json|bun\.lock|bunfig\.toml|Cargo\.(toml|lock)|build\.rs)$/,
		"dependencies and scripts",
	],
	[/(^|\/)(tsconfig[^/]*\.json|Dockerfile[^/]*|AGENTS\.md|CLAUDE\.md)$/, "configuration"],
	[/\.config\.[cm]?[jt]s$/, "configuration"],
	[/^packages\/sql\/migrations\//, "migrations"],
	[/^frontend\/tests\/performance\//, "performance budgets"],
	[/(^|\/)(generated|out|node_modules)\/|\.gen\.ts$|^frontend\/src-tauri\/gen\//, "generated files"],
];
export const MANIFEST = "scripts/testing/test-manifest.json";

export function pathProblems(paths: string[]) {
	return paths.flatMap(path => {
		if (path === MANIFEST) return [];
		if (!ALLOWED.test(path)) return [`${path}: outside the application code.`];
		const match = FORBIDDEN.find(([pattern]) => pattern.test(path));
		return match ? [`${path}: ${match[1]} may not change.`] : [];
	});
}

export const isTest = (path: string) => TEST_FILE.test(path);

const count = (source: string, pattern: RegExp) => source.match(pattern)?.length ?? 0;
const TESTS = /\b(?:test|it)(?:\.\w+)*\s*\(|#\[(?:\w+::)?test\]/g;
const ASSERTIONS = /\bexpect(?:\.\w+)?\s*\(|\bassert\w*!?\s*\(/g;
const DISABLED =
	/\b(?:test|it|describe)\.(?:skip|only|todo|fixme|failing|skipIf|if|todoIf)\b|#\[ignore|@ts-(?:ignore|nocheck|expect-error)|eslint-disable|biome-ignore/g;

/** Each changed file before and after; `undefined` where it does not exist. */
export function contentProblems(files: { after?: string; before?: string; path: string }[]) {
	return files.flatMap(({ after = "", before = "", path }) => {
		const problems: string[] = [];
		if (count(after, DISABLED) > count(before, DISABLED))
			problems.push(`${path}: skips a test or silences a check.`);
		if (count(after, TESTS) < count(before, TESTS)) problems.push(`${path}: removes tests.`);
		if (isTest(path) && count(after, ASSERTIONS) < count(before, ASSERTIONS))
			problems.push(`${path}: removes assertions.`);
		return problems;
	});
}
