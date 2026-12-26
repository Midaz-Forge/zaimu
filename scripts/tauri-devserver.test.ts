import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	buildCommands,
	devConfig,
	devServerUrl,
	suffixDebugApplicationId,
	withFiles,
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
		const android = devConfig("android", "https://web.example.com/", base);
		expect(android).not.toHaveProperty("identifier");
		expect(android).toHaveProperty("app.androidTauriProtocolHostname", "com.example.app.dev");
		const ios = devConfig("ios", "https://web.example.com/", base);
		expect(ios).toHaveProperty("identifier", "com.example.app.dev");
		expect(ios).not.toHaveProperty("app");
	});

	test("gives desktop builds a distinct mainBinaryName so installers do not collide", () => {
		expect(devConfig("desktop", "https://web.example.com/", base)).toHaveProperty(
			"mainBinaryName",
			"example-dev",
		);
		expect(devConfig("windows", "https://web.example.com/", base)).toHaveProperty(
			"mainBinaryName",
			"example-dev",
		);
		expect(
			devConfig("desktop", "https://web.example.com/", { ...base, mainBinaryName: "my-app" }),
		).toHaveProperty("mainBinaryName", "my-app-dev");
		expect(devConfig("android", "https://web.example.com/", base)).not.toHaveProperty("mainBinaryName");
		expect(devConfig("ios", "https://web.example.com/", base)).not.toHaveProperty("mainBinaryName");
	});

	test("uses a staging profile so the app installs beside staging instead of production", () => {
		const desktop = devConfig("desktop", "https://web.example.com/", base, "staging");
		expect(desktop).toHaveProperty("identifier", "com.example.app.staging");
		expect(desktop).toHaveProperty("mainBinaryName", "example-staging");
		expect(desktop).toHaveProperty("productName", "Example Staging");

		const android = devConfig("android", "https://web.example.com/", base, "staging");
		expect(android).not.toHaveProperty("identifier");
		expect(android).toHaveProperty("app.androidTauriProtocolHostname", "com.example.app.staging");

		const ios = devConfig("ios", "https://web.example.com/", base, "staging");
		expect(ios).toHaveProperty("identifier", "com.example.app.staging");
		expect(ios).not.toHaveProperty("app");
	});

	test("rejects an unsafe profile", () => {
		expect(() => devConfig("desktop", "https://web.example.com/", base, "Staging")).toThrow();
		expect(() => devConfig("desktop", "https://web.example.com/", base, "dev server")).toThrow();
		expect(() => devConfig("desktop", "https://web.example.com/", base, "-dev")).toThrow();
		expect(() => devConfig("desktop", "https://web.example.com/", base, "dev-")).toThrow();
	});

	test("builds one Android APK per architecture in a single build", () => {
		const commands = buildCommands("android", {}, ["--target", "aarch64"]);
		expect(commands).toHaveLength(1);
		expect(commands[0]).toContain("--split-per-abi");
		expect(commands[0]?.slice(-2)).toEqual(["--target", "aarch64"]);
	});

	test("suffixes the application id of the checked-in Android project", () => {
		const gradle = readFileSync(
			join(import.meta.dir, "../frontend/src-tauri/gen/android/app/build.gradle.kts"),
			"utf8",
		);
		expect(suffixDebugApplicationId(gradle)).toContain('applicationIdSuffix = ".dev"');
		expect(suffixDebugApplicationId(gradle, "staging")).toContain('applicationIdSuffix = ".staging"');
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
