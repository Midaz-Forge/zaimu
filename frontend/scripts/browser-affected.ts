/**
 * Decides which browser scenarios depend on a set of changed files.
 *
 * A scenario depends on everything it reaches at runtime:
 * - the modules it imports (support helpers, fixtures and their components, transitively);
 * - the fixture pages it opens (`tests/browser/**\/*.html` and the module their scripts load);
 * - the screens it visits (`goto("/loans")`, `covers({ screens: [...] })`) and their layout routes;
 * - the modals it declares (`covers({ modals: [...] })`), by component or folder name.
 *
 * Changing a file that a scenario reaches selects it. Changing a tool or config that reaches every scenario (lockfile,
 * Vite/Playwright config, global stylesheet, the browser runner itself, a file outside the frontend that is not
 * documentation) selects every scenario. Paths are repository-relative for `changed` and frontend-relative for
 * everything read from disk.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";

/** A change that reaches every scenario. */
export const ALL = "*";

const MODULE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".json"];

/** Files whose change can alter any scenario: the lockfile, the build and browser harness, global styles. */
const GLOBAL = new RegExp(
	[
		"^(?:package\\.json|bun\\.lockb?|package-lock\\.json|pnpm-lock\\.yaml)$",
		"^(?:tsconfig\\.json|index\\.html)$",
		"^(?:tailwind|postcss|kubb|vitest)\\.config\\.[cm]?[jt]s$",
		"^(?:vite|playwright)(?:\\.[^/]+)?\\.config\\.[cm]?[jt]s$",
		"^src/(?:index|globals)\\.css$",
		"^scripts/(?:test-browser|browser-affected|browser-selection)\\.ts$",
	].join("|"),
);

/** Paths outside the frontend that cannot change what it renders or how the scenarios run. */
const IGNORED_OUTSIDE =
	/^(?:\.(?:agents|claude|codex|serena|github)\/|docs\/|plans\/|observability\/|[^/]*\.md$)/;

export interface Sources {
	/** Text of every file under the frontend a scenario can reach, by frontend-relative path. */
	files: Record<string, string>;
	/** Text of every browser scenario, by frontend-relative path. */
	specs: Record<string, string>;
}

const EXTENSIONS = ["src/**/*", "tests/browser/**/*"];
const TEXT = /\.(?:[cm]?[jt]sx?|css|json|html)$/;

/** Reads the reachable sources of the frontend at `root`. */
export function readSources(root: string): Sources {
	const files: Record<string, string> = {};
	const specs: Record<string, string> = {};
	for (const entry of EXTENSIONS)
		for (const path of new Bun.Glob(entry).scanSync({ cwd: root })) {
			const full = join(root, path);
			if (!TEXT.test(path) || !statSync(full).isFile()) continue;
			const text = readFileSync(full, "utf8");
			files[path] = text;
			if (path.endsWith(".spec.ts")) specs[path] = text;
		}
	return { files, specs };
}

/** Normalizes a URL path: no query, no hash, no trailing slash except for the root. */
function normalizePath(path: string) {
	const clean = path.replace(/[?#].*$/, "");
	return clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
}

const toPosix = (path: string) => path.split("\\").join("/");

/** Repository-relative paths to frontend-relative ones, `ALL` for a change that reaches every scenario. */
export function frontendChanges(changed: string[]): string[] {
	return changed.flatMap(file => {
		const path = toPosix(file).replace(/^\.\//, "");
		if (path.startsWith("frontend/")) return [path.slice("frontend/".length)];
		if (IGNORED_OUTSIDE.test(path)) return [];
		return [ALL];
	});
}

/** Module specifiers a file loads at runtime, skipping type-only imports. */
function specifiers(text: string): string[] {
	const found: string[] = [];
	for (const match of text.matchAll(
		/\b(?:import|export)\s+(type\s+)?(?:[^;"']*?\sfrom\s+)?["']([^"']+)["']/g,
	))
		if (!match[1]) found.push(match[2]!);
	for (const match of text.matchAll(/\bimport\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) found.push(match[1]!);
	return found;
}

function resolveModule(from: string, specifier: string, files: Record<string, string>) {
	const clean = specifier.replace(/[?#].*$/, "");
	let base: string;
	if (clean.startsWith("@/")) base = `src/${clean.slice(2)}`;
	else if (clean.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(from), clean));
	else return;
	if (base.startsWith("..")) return;
	const candidates = [
		base,
		...MODULE_EXTENSIONS.map(extension => base + extension),
		...MODULE_EXTENSIONS.map(extension => `${base}/index${extension}`),
	];
	return candidates.find(path => path in files);
}

/** HTML attributes and inline module imports that load a script or stylesheet. */
function htmlModules(html: string, path: string, files: Record<string, string>) {
	const found: string[] = [];
	for (const match of html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)) {
		const value = match[1]!.replace(/[?#].*$/, "");
		if (/^(?:https?:|\/\/|data:|#)/.test(value)) continue;
		if (value.startsWith("/")) {
			const base = posix.normalize(value.slice(1));
			if (base in files) found.push(base);
			continue;
		}
		const resolved = resolveModule(path, value, files);
		if (resolved) found.push(resolved);
	}
	return found;
}

interface Route {
	pattern: string;
	file: string;
}

/** Routes declared by the files of `src/routes`, from `createFileRoute("/path")`. */
function readRoutes(files: Record<string, string>): Route[] {
	const routes: Route[] = [];
	for (const [path, text] of Object.entries(files)) {
		if (!/^src\/routes\/.*\.[jt]sx?$/.test(path)) continue;
		for (const match of text.matchAll(/\bcreateFileRoute(?:<[^>]*>)?\(\s*["'`]([^"'`]+)["'`]/g)) {
			const pattern = normalizePath(match[1]!);
			// Pathless layouts (`_storefront`) have no URL of their own.
			if (pattern.split("/").some(segment => segment.startsWith("_"))) continue;
			routes.push({ file: path, pattern });
		}
	}
	return routes;
}

const segments = (path: string) => path.split("/").filter(Boolean);

/** Whether a route pattern with `$param` segments matches `path`, or equals it. */
function matchesPattern(pattern: string, path: string) {
	const expected = segments(pattern);
	const actual = segments(path);
	return (
		expected.length === actual.length &&
		expected.every((segment, index) => segment.startsWith("$") || segment === actual[index])
	);
}

/** The routes a screen path belongs to: its exact route, its layout ancestors, the root and the app entry. */
function routeDependencies(path: string, routes: Route[], files: Record<string, string>) {
	const deps: string[] = [];
	const matched = routes.filter(route => matchesPattern(route.pattern, path));
	for (const route of matched) {
		const parts = segments(route.pattern);
		for (let length = 1; length < parts.length; length++) {
			const prefix = parts.slice(0, length);
			for (const ancestor of routes) {
				const candidate = segments(ancestor.pattern);
				if (
					candidate.length === length &&
					candidate.every((segment, index) => segment.startsWith("$") || segment === prefix[index])
				)
					deps.push(ancestor.file);
			}
		}
		deps.push(route.file);
	}
	if (matched.length) {
		if ("src/routes/__root.tsx" in files) deps.push("src/routes/__root.tsx");
		if ("src/main.tsx" in files) deps.push("src/main.tsx");
	}
	return deps;
}

/** Literal or template paths a chunk of test code navigates to (`/loans`, `${baseURL}/debt`). */
function navigatedPaths(text: string): string[] {
	const paths: string[] = [];
	for (const match of text.matchAll(/(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g)) {
		let value = match[2]!;
		while (value.startsWith("${")) value = value.replace(/^\$\{[^}]*\}/, "");
		if (value.includes("${") || value.startsWith("//") || value.includes("://")) continue;
		if (!value.startsWith("/") || /\s/.test(value) || value.startsWith("/tests/browser/")) continue;
		paths.push(normalizePath(value));
	}
	return paths;
}

/** Names declared in `covers({ screens: [...], modals: [...] })`. */
function covers(text: string, kind: "screens" | "modals"): string[] {
	return [...text.matchAll(/\bcovers\(\{([\s\S]*?)\}\)/g)].flatMap(([, body]) => {
		const list = new RegExp(`\\b${kind}:\\s*\\[([^\\]]*)\\]`).exec(body!)?.[1] ?? "";
		return [...list.matchAll(/["'`]([^"'`]+)["'`]/g)].map(match => match[1]!);
	});
}

/** Component file(s) of a modal, by file basename or folder name. */
function modalFiles(name: string, files: Record<string, string>) {
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const names = new RegExp(`^src/.*/(?:${escaped}\\.(?:tsx?|jsx?)|${escaped}/index\\.(?:tsx?|jsx?))$`);
	return Object.keys(files).filter(path => names.test(path));
}

/** Fixture HTML files a chunk of test code opens. */
function fixturePages(text: string, files: Record<string, string>) {
	return [...text.matchAll(/tests\/browser\/[A-Za-z0-9_./-]+\.html/g)]
		.map(match => match[0])
		.filter(path => path in files);
}

/** Every file a scenario reaches, including itself and its support modules. */
function scenarioFiles(spec: string, sources: Sources, routes: Route[], closure: (path: string) => string[]) {
	const seen = new Set<string>();
	const queue = [spec];
	const add = (path: string) => {
		if (!seen.has(path)) {
			seen.add(path);
			queue.push(path);
		}
	};
	while (queue.length) {
		const path = queue.pop()!;
		// Route files are reached through navigation, never through the whole generated route tree.
		if (path === "src/routeTree.gen.ts") continue;
		for (const next of closure(path)) if (next !== "src/routeTree.gen.ts") add(next);
		if (!path.startsWith("tests/browser/")) continue;
		const text = sources.files[path] ?? "";
		for (const page of fixturePages(text, sources.files)) {
			add(page);
			for (const next of closure(page)) add(next);
		}
		for (const navigated of navigatedPaths(text))
			for (const file of routeDependencies(navigated, routes, sources.files)) add(file);
		for (const screen of covers(text, "screens"))
			for (const file of routeDependencies(normalizePath(screen), routes, sources.files)) add(file);
		for (const modal of covers(text, "modals"))
			for (const file of modalFiles(modal, sources.files)) add(file);
	}
	return seen;
}

/**
 * Every spec reached by a changed frontend file, or every spec when a global change is among them. An empty change
 * selects none.
 */
export function selectAffected(sources: Sources, changed: string[]): string[] {
	const all = Object.keys(sources.specs).sort();
	if (changed.includes(ALL)) return all;
	if (!changed.length) return [];

	const changedSet = new Set(changed);
	if (changed.some(path => GLOBAL.test(path))) return all;

	const routes = readRoutes(sources.files);
	const modules = new Map<string, string[]>();
	const closure = (path: string): string[] => {
		let known = modules.get(path);
		if (known) return known;
		known = [];
		for (const specifier of specifiers(sources.files[path] ?? "")) {
			const resolved = resolveModule(path, specifier, sources.files);
			if (resolved) known.push(resolved);
		}
		if (path.endsWith(".html"))
			known.push(...htmlModules(sources.files[path] ?? "", path, sources.files));
		modules.set(path, known);
		return known;
	};

	return all.filter(spec => {
		if (changedSet.has(spec)) return true;
		for (const path of scenarioFiles(spec, sources, routes, closure))
			if (changedSet.has(path)) return true;
		return false;
	});
}

/**
 * Repository-relative paths changed against `base` (when given) or, without it, the uncommitted changes plus the
 * commits of the current branch since its merge base with `main`/`master`. `undefined` when Git cannot tell: run
 * every scenario then.
 */
export function changedFiles(repoRoot: string, base?: string): string[] | undefined {
	// A pre-commit hook exports GIT_DIR and GIT_INDEX_FILE; the repository's own Git must not inherit them.
	const env = { ...process.env };
	for (const name of [
		"GIT_ALTERNATE_OBJECT_DIRECTORIES",
		"GIT_COMMON_DIR",
		"GIT_DIR",
		"GIT_INDEX_FILE",
		"GIT_OBJECT_DIRECTORY",
		"GIT_PREFIX",
		"GIT_WORK_TREE",
	])
		delete env[name];
	const git = (args: string[]) => {
		try {
			return execFileSync("git", args, {
				cwd: repoRoot,
				encoding: "utf8",
				env,
				stdio: ["ignore", "pipe", "ignore"],
			});
		} catch {
			return undefined;
		}
	};
	const files = new Set<string>();
	const lines = (output: string | undefined) =>
		(output ?? "")
			.split("\n")
			.map(line => line.trim())
			.filter(Boolean);

	if (base) {
		const output = git(["diff", "--name-only", `${base}...HEAD`]);
		if (output === undefined) return undefined;
		for (const line of lines(output)) files.add(line);
		return [...files].sort();
	}

	const head = git(["diff", "--name-only", "HEAD"]);
	if (head === undefined) return undefined;
	for (const line of lines(head)) files.add(line);
	for (const line of lines(git(["ls-files", "--others", "--exclude-standard"]))) files.add(line);
	for (const branch of ["main", "origin/main", "master", "origin/master"]) {
		const merged = git(["merge-base", "HEAD", branch]);
		if (merged === undefined) continue;
		for (const line of lines(git(["diff", "--name-only", merged.trim(), "HEAD"]))) files.add(line);
		break;
	}
	return [...files].sort();
}

/** Reads the changed files of the CI job: `BROWSER_CHANGED_FILES` is a JSON array, `["*"]` meaning all. */
export function ciChanges(env: Record<string, string | undefined> = process.env) {
	const raw = env.BROWSER_CHANGED_FILES;
	if (raw === undefined || raw === "") return undefined;
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) && parsed.every(item => typeof item === "string") ? parsed : undefined;
	} catch {
		return undefined;
	}
}
