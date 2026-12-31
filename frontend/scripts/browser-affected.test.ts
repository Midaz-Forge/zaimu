import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	ALL,
	changedFiles,
	ciChanges,
	frontendChanges,
	readSources,
	selectAffected,
	type Sources,
} from "./browser-affected";

const frontend = resolve(import.meta.dir, "..");

const baseFiles: Sources["files"] = {
	"src/components/ChildOnly.tsx": "",
	"src/components/FixtureOnly.tsx": "",
	"src/components/Layout.tsx": "",
	"src/components/ModalDialog.tsx": "",
	"src/components/NestedOnly.tsx": "",
	"src/components/OnlyA.tsx": "",
	"src/components/OnlyC.tsx": "",
	"src/components/OnlyCovered.tsx": "",
	"src/components/Shared.tsx": "",
	"src/index.css": "",
	"src/main.tsx":
		'import "./index.css"; import { App } from "@/App"; import { routeTree } from "./routeTree.gen";',
	"src/pages/Child.tsx": 'import { ChildOnly } from "@/components/ChildOnly";',
	"src/pages/Nested.tsx": 'import { NestedOnly } from "@/components/NestedOnly";',
	"src/pages/PageA.tsx":
		'import { Shared } from "@/components/Shared"; import { OnlyA } from "@/components/OnlyA";',
	"src/pages/PageB.tsx": 'import { Shared } from "@/components/Shared";',
	"src/pages/PageC.tsx": 'import { OnlyC } from "@/components/OnlyC";',
	"src/pages/PageCovered.tsx": 'import { OnlyCovered } from "@/components/OnlyCovered";',
	"src/routes/__root.tsx": 'import { Outlet } from "@tanstack/react-router";',
	"src/routes/a.tsx":
		'import { createFileRoute } from "@tanstack/react-router";\nimport { PageA } from "@/pages/PageA";\nexport const Route = createFileRoute("/a")({ component: PageA });',
	"src/routes/b.tsx":
		'import { createFileRoute } from "@tanstack/react-router";\nimport { PageB } from "@/pages/PageB";\nexport const Route = createFileRoute("/b")({ component: PageB });',
	"src/routes/c.tsx":
		'import { createFileRoute } from "@tanstack/react-router";\nimport { PageC } from "@/pages/PageC";\nexport const Route = createFileRoute("/c")({ component: PageC });',
	"src/routes/covered.tsx":
		'import { createFileRoute } from "@tanstack/react-router";\nimport { PageCovered } from "@/pages/PageCovered";\nexport const Route = createFileRoute("/covered")({ component: PageCovered });',
	"src/routes/nested/child.tsx":
		'import { createFileRoute } from "@tanstack/react-router";\nimport { Child } from "@/pages/Child";\nexport const Route = createFileRoute("/nested/child")({ component: Child });',
	"src/routes/nested/index.tsx":
		'import { createFileRoute } from "@tanstack/react-router";\nexport const Route = createFileRoute("/nested/")({ component: () => null });',
	"src/routeTree.gen.ts": 'import { A } from "@/routes/a";',
	"tests/browser/a.spec.ts": 'test.beforeEach(({ page }) => page.goto("/a"));',
	"tests/browser/b.spec.ts": 'test.beforeEach(({ page }) => page.goto("/b"));',
	"tests/browser/c.spec.ts": 'test.beforeEach(({ page }) => page.goto("/c"));',
	"tests/browser/covers.spec.ts": 'covers({ screens: ["/covered"], modals: ["ModalDialog"] });',
	"tests/browser/fixture.spec.ts":
		'import "jsdom"; test.beforeEach(({ page }) => page.goto("/tests/browser/fixtures/one.html"));',
	"tests/browser/fixtures/FixtureOne.tsx":
		'import { Shared } from "@/components/Shared"; import { FixtureOnly } from "@/components/FixtureOnly";',
	"tests/browser/fixtures/one.html": '<script type="module" src="./FixtureOne.tsx"></script>',
	"tests/browser/template.spec.ts":
		"test.beforeEach(({ baseURL, page }) => page.goto(`${baseURL}/nested/child?x=1`));",
};
const baseSpecs = Object.fromEntries(Object.entries(baseFiles).filter(([path]) => path.endsWith(".spec.ts")));
const sources: Sources = { files: baseFiles, specs: baseSpecs };

test("a shared component selects the pages that use it and not the others", () => {
	expect(selectAffected(sources, ["src/components/Shared.tsx"])).toEqual([
		"tests/browser/a.spec.ts",
		"tests/browser/b.spec.ts",
		"tests/browser/fixture.spec.ts",
	]);
});

test("a page-only component selects only its page", () => {
	expect(selectAffected(sources, ["src/components/OnlyA.tsx"])).toEqual(["tests/browser/a.spec.ts"]);
});

test("a fixture component selects the scenario that opens its fixture page", () => {
	expect(selectAffected(sources, ["src/components/FixtureOnly.tsx"])).toEqual([
		"tests/browser/fixture.spec.ts",
	]);
});

test("the root layout and the app entry reach every screen but not the fixture scenarios", () => {
	expect(selectAffected(sources, ["src/routes/__root.tsx"])).toEqual([
		"tests/browser/a.spec.ts",
		"tests/browser/b.spec.ts",
		"tests/browser/c.spec.ts",
		"tests/browser/covers.spec.ts",
		"tests/browser/template.spec.ts",
	]);
	expect(selectAffected(sources, ["src/main.tsx"])).toEqual([
		"tests/browser/a.spec.ts",
		"tests/browser/b.spec.ts",
		"tests/browser/c.spec.ts",
		"tests/browser/covers.spec.ts",
		"tests/browser/template.spec.ts",
	]);
});

test("a layout route reaches the screens beneath it and another route does not", () => {
	const nested: Sources = {
		files: {
			...baseFiles,
			"src/routes/nested.tsx":
				'import { createFileRoute } from "@tanstack/react-router";\nimport { Layout } from "@/components/Layout";\nexport const Route = createFileRoute("/nested")({ component: Layout });',
		},
		specs: baseSpecs,
	};
	expect(selectAffected(nested, ["src/components/Layout.tsx"])).toEqual(["tests/browser/template.spec.ts"]);
});

test("covers selects screens and modals without a navigation in the spec", () => {
	expect(selectAffected(sources, ["src/components/OnlyCovered.tsx"])).toEqual([
		"tests/browser/covers.spec.ts",
	]);
	expect(selectAffected(sources, ["src/components/ModalDialog.tsx"])).toEqual([
		"tests/browser/covers.spec.ts",
	]);
});

test("a changed spec selects itself, and the route tree alone selects nothing", () => {
	expect(selectAffected(sources, ["tests/browser/b.spec.ts"])).toEqual(["tests/browser/b.spec.ts"]);
	expect(selectAffected(sources, ["src/routeTree.gen.ts"])).toEqual([]);
});

test("type-only imports do not create a dependency", () => {
	const typed: Sources = {
		files: {
			...baseFiles,
			"tests/browser/b.spec.ts":
				'import type { Shape } from "../../src/components/OnlyC";\ntest.beforeEach(({ page }) => page.goto("/b"));',
		},
		specs: {
			...baseSpecs,
			"tests/browser/b.spec.ts": 'import type { Shape } from "../../src/components/OnlyC";',
		},
	};
	expect(selectAffected(typed, ["src/components/OnlyC.tsx"])).toEqual(["tests/browser/c.spec.ts"]);
});

test("global tooling and non-frontend changes reach every scenario; docs and no change reach none", () => {
	const all = Object.keys(baseSpecs).sort();
	expect(selectAffected(sources, [ALL])).toEqual(all);
	expect(selectAffected(sources, ["package.json"])).toEqual(all);
	expect(selectAffected(sources, ["vite.config.ts"])).toEqual(all);
	expect(selectAffected(sources, ["src/index.css"])).toEqual(all);
	expect(selectAffected(sources, ["scripts/test-browser.ts"])).toEqual(all);
	expect(selectAffected(sources, [])).toEqual([]);
});

test("changed repository paths map to frontend paths or a global change", () => {
	expect(frontendChanges(["frontend/src/components/Shared.tsx"])).toEqual(["src/components/Shared.tsx"]);
	expect(frontendChanges(["README.md", ".github/workflows/checks.yml", "docs/x.md"])).toEqual([]);
	expect(frontendChanges(["backend/src/x.ts", "frontend/package.json"])).toEqual([ALL, "package.json"]);
});

test("CI reads the changed files from the environment and ignores an invalid value", () => {
	expect(ciChanges({ BROWSER_CHANGED_FILES: '["frontend/src/a.ts"]' })).toEqual(["frontend/src/a.ts"]);
	expect(ciChanges({ BROWSER_CHANGED_FILES: "[*]" })).toBeUndefined();
	expect(ciChanges({})).toBeUndefined();
});

test("changedFiles diffs a Git checkout against a base and against the working tree", () => {
	const dir = mkdtempSync(join(tmpdir(), "browser-affected-"));
	try {
		const env: Record<string, string | undefined> = {
			...process.env,
			GIT_AUTHOR_EMAIL: "t@t",
			GIT_AUTHOR_NAME: "t",
			GIT_COMMITTER_EMAIL: "t@t",
			GIT_COMMITTER_NAME: "t",
		};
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
		const git = (...args: string[]) => {
			const result = Bun.spawnSync(["git", ...args], { cwd: dir, env });
			expect(result.exitCode).toBe(0);
			return result.stdout.toString();
		};
		git("init", "-q", "-b", "main");
		writeFileSync(join(dir, "a.txt"), "a");
		git("add", ".");
		git("commit", "-q", "-m", "one");
		const base = git("rev-parse", "HEAD").trim();
		git("checkout", "-q", "-b", "feature");
		writeFileSync(join(dir, "b.txt"), "b");
		git("add", ".");
		git("commit", "-q", "-m", "two");
		writeFileSync(join(dir, "c.txt"), "c");
		expect(changedFiles(dir, base)).toEqual(["b.txt"]);
		expect(changedFiles(dir)).toEqual(["b.txt", "c.txt"]);
		expect(changedFiles(dir, "does-not-exist")).toBeUndefined();
	} finally {
		rmSync(dir, { force: true, recursive: true });
	}
});

test("the real frontend maps a route change to its scenario only", () => {
	const real = readSources(frontend);
	expect(selectAffected(real, ["src/routes/tools/loan-comparison.tsx"])).toContain(
		"tests/browser/loan-comparison.spec.ts",
	);
	expect(selectAffected(real, ["src/routes/tools/loan-comparison.tsx"])).not.toContain(
		"tests/browser/toasts.spec.ts",
	);
	expect(selectAffected(real, ["src/components/ui/Sonner.tsx"])).toContain("tests/browser/toasts.spec.ts");
});
