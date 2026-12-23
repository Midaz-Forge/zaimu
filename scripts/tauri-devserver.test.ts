import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devConfig, devServerUrl, suffixDebugApplicationId, withFiles } from "./tauri-devserver";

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

	test("restores changed files and removes created ones, even after a failure", async () => {
		const directory = mkdtempSync(join(tmpdir(), "tauri-devserver-"));
		const existing = join(directory, "existing");
		const created = join(directory, "nested/created");
		writeFileSync(existing, "original");
		const changes = new Map([
			[existing, "changed"],
			[created, "new"],
		]);
		await expect(
			withFiles(changes, async () => {
				expect(readFileSync(existing, "utf8")).toBe("changed");
				throw new Error("build failed");
			}),
		).rejects.toThrow("build failed");
		expect(readFileSync(existing, "utf8")).toBe("original");
		expect(existsSync(created)).toBe(false);
		rmSync(directory, { force: true, recursive: true });
	});
});
