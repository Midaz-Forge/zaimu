import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	androidTargets,
	devConfig,
	devServerUrl,
	prepareWorkspace,
	suffixDebugApplicationId,
} from "./tauri-devserver";

const base = { identifier: "com.example.app", productName: "Example" };

describe("tauri-devserver", () => {
	test("prefers the explicit URL and falls back to the public web URL", () => {
		const web = { VITE_PUBLIC_WEB_URL: "https://web.example.com" };
		expect(devServerUrl(web)).toBe("https://web.example.com/");
		expect(devServerUrl({ ...web, TAURI_DEVSERVER_URL: "http://localhost:5173" })).toBe(
			"http://localhost:5173/",
		);
		expect(() => devServerUrl({})).toThrow();
		expect(() => devServerUrl({ TAURI_DEVSERVER_URL: "localhost:5173" })).toThrow();
	});

	test("keeps the Android identifier, which names the Kotlin package", () => {
		expect(devConfig("android", "https://web.example.com/", base)).not.toHaveProperty("identifier");
		expect(devConfig("ios", "https://web.example.com/", base)).toHaveProperty(
			"identifier",
			"com.example.app.dev",
		);
	});

	test("suffixes the application id of the checked-in Android project", () => {
		const gradle = readFileSync(
			join(import.meta.dir, "../frontend/src-tauri/gen/android/app/build.gradle.kts"),
			"utf8",
		);
		expect(suffixDebugApplicationId(gradle)).toContain('applicationIdSuffix = ".dev"');
		expect(() => suffixDebugApplicationId("android {}")).toThrow();
	});

	test("builds every Android architecture unless targets are given", () => {
		expect(androidTargets([])).toEqual({ rest: [], targets: ["aarch64", "armv7", "i686", "x86_64"] });
		expect(androidTargets(["-t", "aarch64", "armv7", "--verbose"])).toEqual({
			rest: ["--verbose"],
			targets: ["aarch64", "armv7"],
		});
		expect(() => androidTargets(["--target", "mips"])).toThrow();
	});

	test("isolates each build in a copy and leaves the checked-in project alone", () => {
		const directory = mkdtempSync(join(tmpdir(), "tauri-devserver-"));
		const native = join(directory, "src-tauri");
		const gradle = 'getByName("debug") {\n}\n';
		for (const [file, content] of [
			["gen/android/app/build.gradle.kts", gradle],
			["gen/android/build.gradle.kts", ""],
			["target/heavy", "x"],
		] as const) {
			mkdirSync(dirname(join(native, file)), { recursive: true });
			writeFileSync(join(native, file), content);
		}
		const workspace = join(directory, "workspace");
		prepareWorkspace(native, workspace, "Example Dev");

		const android = join(workspace, "src-tauri/gen/android");
		expect(readFileSync(join(android, "app/build.gradle.kts"), "utf8")).toContain('".dev"');
		expect(readFileSync(join(android, "app/src/debug/res/values/strings.xml"), "utf8")).toContain(
			"Example Dev",
		);
		expect(readFileSync(join(android, "build.gradle.kts"), "utf8")).toContain("build/modules/$name");
		expect(existsSync(join(workspace, "package.json"))).toBe(true);
		expect(existsSync(join(workspace, "src-tauri/target"))).toBe(false);
		expect(readFileSync(join(native, "gen/android/app/build.gradle.kts"), "utf8")).toBe(gradle);
		rmSync(directory, { force: true, recursive: true });
	});
});
