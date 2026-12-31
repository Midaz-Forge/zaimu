import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { choosesTests } from "./browser-selection";

const frontend = resolve(import.meta.dir, "..");
const script = "scripts/test-browser.ts";

test("names, grep and Playwright choices select specs; bare flags do not", () => {
	expect(choosesTests(["toasts.spec.ts"])).toBe(true);
	expect(choosesTests(["tests/browser/toasts.spec.ts:12"])).toBe(true);
	expect(choosesTests(["-g", "sixth toast"])).toBe(true);
	expect(choosesTests(["--grep=toast"])).toBe(true);
	expect(choosesTests(["--last-failed"])).toBe(true);
	expect(choosesTests(["--headed"])).toBe(false);
	expect(choosesTests(["--config", "other.config.ts"])).toBe(false);
	expect(choosesTests(["--project", "mobile"])).toBe(false);
});

test("without named specs the script runs nothing when no changed file reaches a scenario", () => {
	const result = Bun.spawnSync(["bun", script], {
		cwd: frontend,
		env: { ...process.env, BROWSER_CHANGED_FILES: "[]", CI: "" },
		stderr: "pipe",
		stdout: "pipe",
	});
	expect(result.exitCode).toBe(0);
	expect(result.stdout.toString()).toContain("No browser scenario depends on the changed files");
});
